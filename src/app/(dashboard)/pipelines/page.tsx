"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { TEAM_COLUMNS } from "@/lib/team";
import type { Pipeline, PipelineStage, Deal } from "@/types";
import { PipelineBoard } from "@/components/pipelines/pipeline-board";
import { PipelineSettings } from "@/components/pipelines/pipeline-settings";
import { DealForm } from "@/components/pipelines/deal-form";
import { PipelineAnalytics } from "@/components/pipelines/pipeline-analytics";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChevronDown, Ellipsis, Plus, Settings } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { useAuth } from "@/hooks/use-auth";
import { GatedButton } from "@/components/ui/gated-button";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { useTranslations } from "next-intl";

// Pipeline creation is admin-class (settings-tier write under
// the new RLS); deal creation is operational and only requires
// agent+. The two CTAs gate on different `useCan` capabilities,
// not on different copy.

// Spec-defined seed — name and color per the product spec. Names are
// message keys under `Pipelines.page.defaultStages` so the seeded
// stages come out in the UI language.
const SPEC_DEFAULT_STAGES = [
  { nameKey: "newLead", color: "#3b82f6", position: 0 }, // blue
  { nameKey: "qualified", color: "#eab308", position: 1 }, // yellow
  // CRM Imob: a visita é etapa própria do funil imobiliário.
  { nameKey: "visitScheduled", color: "#06b6d4", position: 2 }, // cyan
  { nameKey: "visitDone", color: "#14b8a6", position: 3 }, // teal
  { nameKey: "proposalSent", color: "#f97316", position: 4 }, // orange
  { nameKey: "negotiation", color: "#8b5cf6", position: 5 }, // purple
  { nameKey: "won", color: "#22c55e", position: 6 }, // green
] as const;

export default function PipelinesPage() {
  const t = useTranslations("Pipelines.page");
  const tGate = useTranslations("GatedButton");
  const supabase = createClient();
  const canEditSettings = useCan("edit-settings");
  const canCreateDeals = useCan("send-messages");
  const { accountId } = useAuth();

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("");
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);
  // Funil cujas etapas e negócios já chegaram. Enquanto é outro, a tela mostra
  // o esqueleto em vez de um quadro vazio com totais zerados.
  const [loadedPipelineId, setLoadedPipelineId] = useState("");

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState("");
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Deal form state is lifted here so both the top-bar "Add Deal" and
  // the per-column "+" trigger the same Sheet.
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<Deal | null>(null);
  const [defaultStageId, setDefaultStageId] = useState<string>("");

  // Guard against double-seeding (React StrictMode double-effect in dev).
  const seedAttempted = useRef(false);

  const loadPipelines = useCallback(async () => {
    const { data, error } = await supabase
      .from("pipelines")
      .select("*")
      .order("created_at");
    if (error) {
      console.error("Failed to load pipelines:", error.message);
      return [];
    }
    return data ?? [];
  }, [supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from("pipeline_stages")
        .select("*")
        .eq("pipeline_id", pipelineId)
        .order("position");
      return data ?? [];
    },
    [supabase],
  );

  const loadDeals = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from("deals")
        .select(`*, contact:contacts(*), assignee:profiles!deals_assigned_to_fkey(${TEAM_COLUMNS}), property:properties(id, code, title)`)
        .eq("pipeline_id", pipelineId)
        .order("created_at", { ascending: false });
      return (data ?? []) as Deal[];
    },
    [supabase],
  );

  const seedDefaultPipeline = useCallback(async (): Promise<Pipeline | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return null;
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) return null;
    // Criar funil é do gestor: o corretor espera o primeiro existir.
    if (!canEditSettings) return null;

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name: t("defaultPipelineName") })
      .select()
      .single();

    if (error || !pipeline) {
      console.error("Failed to seed pipeline:", error?.message);
      return null;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${s.nameKey}`),
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    return pipeline as Pipeline;
  }, [supabase, accountId, t, canEditSettings]);

  // Initial load + seed-if-empty
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let list = await loadPipelines();

      if (list.length === 0 && accountId && !seedAttempted.current) {
        seedAttempted.current = true;
        const seeded = await seedDefaultPipeline();
        if (seeded) list = await loadPipelines();
      }

      if (cancelled) return;
      setPipelines(list);
      if (list.length > 0) {
        setSelectedPipelineId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0].id,
        );
      } else {
        setSelectedPipelineId("");
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [loadPipelines, seedDefaultPipeline, accountId]);

  // Load stages + deals whenever selected pipeline changes.
  // Clearing on no-selection is a legitimate sync with URL/prop
  // state; the load completion uses async setters inside promise
  // callbacks (not synchronous in the effect body).
  useEffect(() => {
    if (!selectedPipelineId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStages([]);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDeals([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const [s, d] = await Promise.all([
        loadStages(selectedPipelineId),
        loadDeals(selectedPipelineId),
      ]);
      if (cancelled) return;
      setStages(s);
      setDeals(d);
      setLoadedPipelineId(selectedPipelineId);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals]);

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId("");
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    setStages(await loadStages(selectedPipelineId));
  }, [loadStages, selectedPipelineId]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    setDeals(await loadDeals(selectedPipelineId));
  }, [loadDeals, selectedPipelineId]);

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      // Optimistic update — board already animated; just persist.
      setDeals((prev) =>
        prev.map((d) => (d.id === dealId ? { ...d, stage_id: newStageId } : d)),
      );
      const { error } = await supabase
        .from("deals")
        .update({ stage_id: newStageId })
        .eq("id", dealId);
      if (error) {
        toast.error(t("toastFailedMoveDeal"));
        refreshDeals();
      }
    },
    [supabase, refreshDeals, t],
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      setEditingDeal(null);
      setDefaultStageId(stageId ?? stages[0]?.id ?? "");
      setDealFormOpen(true);
    },
    [stages],
  );

  const handleEditDeal = useCallback((deal: Deal) => {
    setEditingDeal(deal);
    setDefaultStageId(deal.stage_id);
    setDealFormOpen(true);
  }, []);

  // CRM Imob: /pipelines?deal=<id> abre o negócio direto. É para onde o
  // aviso de lead e a tela de Distribuição mandam o corretor.
  const pendingDealId = useRef<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("deal");
    if (!id) return;
    pendingDealId.current = id;
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      const { data } = await supabase
        .from("deals")
        .select("pipeline_id")
        .eq("id", id)
        .maybeSingle();
      if (data?.pipeline_id) {
        setSelectedPipelineId(data.pipeline_id as string);
      } else {
        pendingDealId.current = null;
      }
    })();
  }, [supabase]);

  useEffect(() => {
    const id = pendingDealId.current;
    if (!id) return;
    const deal = deals.find((d) => d.id === id);
    if (!deal) return;
    pendingDealId.current = null;
    // Abre o formulário quando o funil do negócio termina de carregar.
    handleEditDeal(deal);
  }, [deals, handleEditDeal]);

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error(t("toastNotLinkedToAccount"));
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error(t("toastFailedCreatePipeline"));
      setCreating(false);
      return;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: t(`defaultStages.${s.nameKey}`),
      color: s.color,
      position: s.position,
    }));
    await supabase.from("pipeline_stages").insert(stagesPayload);

    setNewPipelineName("");
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success(t("toastPipelineCreated"));
  }

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);

  if (loading) {
    return (
      <>
        <PageHeader title={t("title")} description={t("description")} />
        <BoardSkeleton />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          pipelines.length > 0 ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`${t("selectPipeline")}: ${selectedPipeline?.name ?? ""}`}
                  render={
                    <Button
                      variant="secondary"
                      className="min-w-0 max-sm:basis-full! sm:max-w-72"
                    />
                  }
                >
                  <span className="truncate">
                    {selectedPipeline?.name ?? t("selectPipeline")}
                  </span>
                  <ChevronDown className="text-muted-foreground" strokeWidth={1.8} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  <DropdownMenuRadioGroup
                    value={selectedPipelineId}
                    onValueChange={(id) => setSelectedPipelineId(String(id))}
                  >
                    {pipelines.map((p) => (
                      <DropdownMenuRadioItem
                        key={p.id}
                        value={p.id}
                        closeOnClick
                        className="max-sm:min-h-11"
                      >
                        <span className="truncate">{p.name}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="secondary" />}>
                  <Ellipsis strokeWidth={1.8} />
                  {t("more")}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  {selectedPipeline && (
                    <DropdownMenuItem
                      onClick={() => setSettingsOpen(true)}
                      className="max-sm:min-h-11"
                    >
                      <Settings strokeWidth={1.8} />
                      {t("managePipelines")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    disabled={!canEditSettings}
                    onClick={() => setNewPipelineOpen(true)}
                    className="max-sm:min-h-11"
                  >
                    <Plus strokeWidth={1.8} />
                    <span className="min-w-0">
                      <span className="block">{t("addPipeline")}</span>
                      {/* O motivo fica escrito: item desligado não mostra dica. */}
                      {!canEditSettings && (
                        <span className="block text-xs">
                          {tGate("readOnly", { action: tGate("reasons.createPipelines") })}
                        </span>
                      )}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <GatedButton
                canAct={canCreateDeals}
                gateReason={tGate("reasons.createDeals")}
                disabled={!selectedPipelineId || stages.length === 0}
                onClick={() => handleAddDeal()}
                className="max-sm:w-full"
              >
                <Plus strokeWidth={1.8} />
                {t("addDeal")}
              </GatedButton>
            </>
          ) : null
        }
      />

      {pipelines.length === 0 ? (
        <section className="glass rounded-3xl">
          <EmptyState
            title={t("noPipelinesYet")}
            description={t("createToStartTracking")}
            action={
              <GatedButton
                canAct={canEditSettings}
                gateReason={tGate("reasons.createPipelines")}
                onClick={() => setNewPipelineOpen(true)}
              >
                {t("createPipeline")}
              </GatedButton>
            }
          />
        </section>
      ) : loadedPipelineId !== selectedPipelineId ? (
        <BoardSkeleton />
      ) : stages.length === 0 ? (
        <section className="glass rounded-3xl">
          <EmptyState
            title={t("noStagesTitle")}
            description={t("noStagesHint")}
            action={
              <Button onClick={() => setSettingsOpen(true)}>{t("managePipelines")}</Button>
            }
          />
        </section>
      ) : (
        <div className="space-y-4">
          <PipelineAnalytics stages={stages} deals={deals} />
          <PipelineBoard
            stages={stages}
            deals={deals}
            onDealMoved={handleDealMoved}
            onAddDeal={handleAddDeal}
            onEditDeal={handleEditDeal}
          />
        </div>
      )}

      {/* New Pipeline Dialog */}
      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("newPipeline")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="new-pipeline-name" className="text-xs text-muted-foreground">
              {t("pipelineName")}
            </Label>
            <Input
              id="new-pipeline-name"
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder={t("pipelineNamePlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleCreatePipeline();
              }}
            />
            <p className="text-xs text-muted-foreground">{t("defaultStagesDesc")}</p>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setNewPipelineOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
            >
              {creating ? t("creating") : t("createPipelineBtn")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pipeline Settings */}
      {selectedPipeline && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
          onCreateNewPipeline={() => {
            setSettingsOpen(false);
            setNewPipelineOpen(true);
          }}
        />
      )}

      {/* Deal Form (Sheet) */}
      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        deal={editingDeal}
        pipelineId={selectedPipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />
    </>
  );
}

function BoardSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="h-6 w-full max-w-md animate-pulse rounded-2xl bg-muted" />
      <div className="flex gap-3 overflow-hidden">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-96 w-[85%] shrink-0 animate-pulse rounded-3xl bg-muted sm:w-[300px] lg:w-auto lg:flex-1"
          />
        ))}
      </div>
    </div>
  );
}
