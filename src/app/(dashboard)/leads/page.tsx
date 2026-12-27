"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/layout/page-header";
import { AssignmentHistory } from "@/components/leads/assignment-history";
import { PanelSkeleton } from "@/components/leads/lead-ui";
import { LeadSettingsPanel } from "@/components/leads/lead-settings-panel";
import { LeadSourcesPanel } from "@/components/leads/lead-sources-panel";
import { LeadsOverview } from "@/components/leads/leads-overview";
import { NewLeadDialog } from "@/components/leads/new-lead-dialog";
import { QueuesPanel } from "@/components/leads/queues-panel";
import { RulesPanel } from "@/components/leads/rules-panel";
import { ShiftsPanel } from "@/components/leads/shifts-panel";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { TEAM_COLUMNS } from "@/lib/team";
import type { Profile } from "@/types";

// O trabalho do dia primeiro; depois, os ajustes do gestor.
const TABS = ["overview", "history", "queues", "shifts", "rules", "sources", "settings"] as const;
type Tab = (typeof TABS)[number];

function resolveTab(value: string | null): Tab {
  return TABS.find((tab) => tab === value) ?? "overview";
}

// `useSearchParams` precisa de um Suspense acima dele para a página compilar
// em produção.
export default function LeadsPage() {
  return (
    <Suspense fallback={<PanelSkeleton />}>
      <LeadsPageInner />
    </Suspense>
  );
}

function LeadsPageInner() {
  const t = useTranslations("Leads");
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const canAct = useCan("send-messages");
  const tab = resolveTab(searchParams.get("tab"));
  const tabsRef = useRef<HTMLDivElement>(null);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [newLeadOpen, setNewLeadOpen] = useState(false);
  // Muda quando um lead é cadastrado, para a lista se atualizar na hora.
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("profiles").select(TEAM_COLUMNS).order("full_name");
      if (!cancelled) setProfiles((data ?? []) as Profile[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  // No celular as abas rolam de lado: a ativa sempre fica à vista.
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [tab]);

  function go(next: Tab) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", next);
    router.replace(`/leads?${params.toString()}`, { scroll: false });
  }

  return (
    <div>
      <PageHeader
        title={t("page.title")}
        description={t("page.subtitle")}
        actions={
          canAct ? (
            <Button onClick={() => setNewLeadOpen(true)}>
              <Plus strokeWidth={1.8} />
              {t("overview.newLeadBtn")}
            </Button>
          ) : null
        }
      />

      <div ref={tabsRef} className="mb-6">
        <Segmented
          aria-label={t("tabs.label")}
          options={TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))}
          value={tab}
          onChange={go}
        />
      </div>

      {tab === "overview" && <LeadsOverview profiles={profiles} refreshKey={refreshKey} />}
      {tab === "history" && <AssignmentHistory profiles={profiles} />}
      {tab === "queues" && <QueuesPanel profiles={profiles} />}
      {tab === "shifts" && <ShiftsPanel profiles={profiles} />}
      {tab === "rules" && <RulesPanel profiles={profiles} />}
      {tab === "sources" && <LeadSourcesPanel />}
      {tab === "settings" && <LeadSettingsPanel />}

      <NewLeadDialog
        open={newLeadOpen}
        onOpenChange={setNewLeadOpen}
        onCreated={() => setRefreshKey((key) => key + 1)}
      />
    </div>
  );
}
