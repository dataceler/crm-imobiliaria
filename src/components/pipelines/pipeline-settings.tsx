"use client";

import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  arrayMove,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createClient } from "@/lib/supabase/client";
import type { Pipeline, PipelineStage } from "@/types";
import {
  buildStageUpdateRows,
  reconcileStages,
  sortByPosition,
} from "@/lib/pipelines/stage-sync";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Check, GripVertical, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

const STAGE_COLORS = [
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
];

interface PipelineSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipeline: Pipeline;
  stages: PipelineStage[];
  onPipelinesChanged: () => void;
  onStagesChanged: () => void;
  onCreateNewPipeline: () => void;
}

export function PipelineSettings({
  open,
  onOpenChange,
  pipeline,
  stages,
  onPipelinesChanged,
  onStagesChanged,
  onCreateNewPipeline,
}: PipelineSettingsProps) {
  const t = useTranslations("Pipelines.settings");
  const supabase = createClient();

  const [name, setName] = useState(pipeline.name);
  const [localStages, setLocalStages] = useState<PipelineStage[]>(stages);
  const [newStageName, setNewStageName] = useState("");
  const [newStageColor, setNewStageColor] = useState(STAGE_COLORS[0]);
  const [saving, setSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const wasOpen = useRef(false);

  // Reset form state when the dialog opens or its prop inputs change
  // — legitimate prop-driven sync.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) {
      wasOpen.current = false;
      return;
    }
    if (wasOpen.current) {
      setLocalStages((current) => reconcileStages(current, stages));
      return;
    }
    wasOpen.current = true;
    setName(pipeline.name);
    setLocalStages(sortByPosition(stages));
    setShowDeleteConfirm(false);
  }, [open, pipeline, stages]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  function handleReorder(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = localStages.findIndex((s) => s.id === active.id);
    const newIndex = localStages.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setLocalStages(arrayMove(localStages, oldIndex, newIndex));
  }

  async function handleSave() {
    setSaving(true);

    const existing = await supabase
      .from("pipeline_stages")
      .select("id")
      .eq("pipeline_id", pipeline.id);
    if (existing.error) {
      setSaving(false);
      toast.error(t("toastFailedSave"));
      return;
    }
    const existingIds = new Set((existing.data ?? []).map((row) => row.id as string));

    // One upsert for all stages — batches N stage writes into a single
    // round-trip. Previous implementation did N sequential UPDATEs which
    // latency-scaled linearly with stage count.
    const stageRows = buildStageUpdateRows(localStages, existingIds);

    const [renameRes, stagesRes] = await Promise.all([
      supabase
        .from("pipelines")
        .update({ name: name.trim() })
        .eq("id", pipeline.id),
      supabase.from("pipeline_stages").upsert(stageRows, { onConflict: "id" }),
    ]);

    setSaving(false);

    if (renameRes.error || stagesRes.error) {
      toast.error(t("toastFailedSave"));
      return;
    }

    onOpenChange(false);
    onPipelinesChanged();
    onStagesChanged();
    toast.success(t("toastSaved"));
  }

  async function handleAddStage() {
    const trimmed = newStageName.trim();
    if (!trimmed) return;
    const { data, error } = await supabase
      .from("pipeline_stages")
      .insert({
        pipeline_id: pipeline.id,
        name: trimmed,
        color: newStageColor,
        position: localStages.length,
      })
      .select()
      .single();
    if (error || !data) {
      toast.error(t("toastFailedAddStage"));
      return;
    }
    setLocalStages((current) => [...current, data as PipelineStage]);
    setNewStageName("");
    setNewStageColor(STAGE_COLORS[(localStages.length + 1) % STAGE_COLORS.length]);
    onStagesChanged();
  }

  async function handleRemoveStage(stageId: string) {
    // Refuse to delete if deals still reference the stage (FK would fail).
    const { count } = await supabase
      .from("deals")
      .select("id", { count: "exact", head: true })
      .eq("stage_id", stageId);
    if (count && count > 0) {
      toast.error(t("toastMoveOrDeleteDeals"));
      return;
    }
    const { error } = await supabase
      .from("pipeline_stages")
      .delete()
      .eq("id", stageId);
    if (error) {
      toast.error(t("toastFailedDeleteStage"));
      return;
    }
    setLocalStages((current) => current.filter((s) => s.id !== stageId));
    onStagesChanged();
  }

  async function handleDeletePipeline() {
    setDeleting(true);
    // ON DELETE CASCADE handles deals + stages.
    const { error } = await supabase
      .from("pipelines")
      .delete()
      .eq("id", pipeline.id);
    setDeleting(false);
    if (error) {
      toast.error(t("toastFailedDeletePipeline"));
      return;
    }
    onOpenChange(false);
    onPipelinesChanged();
    toast.success(t("toastDeleted"));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {showDeleteConfirm ? t("deletePipeline") : t("managePipeline")}
          </DialogTitle>
        </DialogHeader>

        {showDeleteConfirm ? (
          <>
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{pipeline.name}</p>
              <p className="text-sm text-muted-foreground">{t("deletePipelineDesc")}</p>
            </div>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setShowDeleteConfirm(false)}>
                {t("cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeletePipeline}
                disabled={deleting}
              >
                {deleting ? t("deleting") : t("deletePipelineBtn")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="grid gap-2">
              <Label htmlFor="pipeline-name" className="text-xs text-muted-foreground">
                {t("pipelineName")}
              </Label>
              <Input
                id="pipeline-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <section className="space-y-3 border-t border-hairline pt-5">
              <div>
                <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
                  {t("stages")}
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("stagesHint")}</p>
              </div>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleReorder}
              >
                <SortableContext
                  items={localStages.map((s) => s.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-2">
                    {localStages.map((stage, index) => (
                      <SortableStageRow
                        key={stage.id}
                        stage={stage}
                        onNameChange={(v) => {
                          const updated = [...localStages];
                          updated[index] = { ...updated[index], name: v };
                          setLocalStages(updated);
                        }}
                        onColorChange={(v) => {
                          const updated = [...localStages];
                          updated[index] = { ...updated[index], color: v };
                          setLocalStages(updated);
                        }}
                        onRemove={() => handleRemoveStage(stage.id)}
                        colors={STAGE_COLORS}
                        t={t}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </section>

            {/* Add new stage */}
            <section className="space-y-3 border-t border-hairline pt-5">
              <h3 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
                {t("newStage")}
              </h3>
              <div className="flex items-center gap-2">
                <Input
                  value={newStageName}
                  onChange={(e) => setNewStageName(e.target.value)}
                  placeholder={t("newStageNamePlaceholder")}
                  aria-label={t("newStageNamePlaceholder")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAddStage();
                  }}
                />
                <Button
                  variant="secondary"
                  onClick={handleAddStage}
                  disabled={!newStageName.trim()}
                >
                  <Plus strokeWidth={1.8} />
                  {t("add")}
                </Button>
              </div>
              <ColorChoices
                value={newStageColor}
                onChange={setNewStageColor}
                colors={STAGE_COLORS}
                t={t}
              />
            </section>

            <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
              <Button variant="ghost" size="sm" onClick={onCreateNewPipeline}>
                <Plus strokeWidth={1.8} />
                {t("createNewPipeline")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setShowDeleteConfirm(true)}
              >
                <Trash2 strokeWidth={1.8} />
                {t("deletePipeline")}
              </Button>
            </div>

            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                {t("cancel")}
              </Button>
              <Button onClick={handleSave} disabled={saving || !name.trim()}>
                {saving ? t("saving") : t("saveChanges")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SortableStageRow({
  stage,
  onNameChange,
  onColorChange,
  onRemove,
  colors,
  t,
}: {
  stage: PipelineStage;
  onNameChange: (v: string) => void;
  onColorChange: (v: string) => void;
  onRemove: () => void;
  colors: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: any;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: stage.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-1 rounded-2xl bg-muted p-1.5"
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="flex h-10 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-200 hover:text-foreground active:cursor-grabbing pointer-coarse:size-11"
        aria-label={t("dragToReorder")}
      >
        <GripVertical className="size-4" strokeWidth={1.8} />
      </button>
      <ColorSwatch value={stage.color} onChange={onColorChange} colors={colors} t={t} />
      <Input
        value={stage.name}
        onChange={(e) => onNameChange(e.target.value)}
        aria-label={t("stageName")}
        className="min-w-0 flex-1"
      />
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onRemove}
        aria-label={t("removeStage", { name: stage.name })}
        className="text-muted-foreground hover:text-destructive"
      >
        <Trash2 strokeWidth={1.8} />
      </Button>
    </div>
  );
}

interface ColorProps {
  value: string;
  onChange: (v: string) => void;
  colors: string[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  t: any;
}

/** A cor da etapa na linha: a amostra abre as opções. */
function ColorSwatch({ value, onChange, colors, t }: ColorProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t("changeColor")}
        className="flex size-9 shrink-0 items-center justify-center rounded-full transition-colors duration-200 hover:bg-accent pointer-coarse:size-11"
      >
        <span
          aria-hidden
          className="size-4 rounded-full"
          style={{ backgroundColor: value }}
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <ColorChoices
          value={value}
          onChange={(color) => {
            onChange(color);
            setOpen(false);
          }}
          colors={colors}
          t={t}
        />
      </PopoverContent>
    </Popover>
  );
}

function ColorChoices({ value, onChange, colors, t }: ColorProps) {
  return (
    <div className="grid w-fit grid-cols-5 gap-1 sm:grid-cols-10">
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          onClick={() => onChange(color)}
          aria-label={t("pickColor", { color })}
          aria-pressed={color === value}
          className="flex size-9 items-center justify-center rounded-full transition-colors duration-200 hover:bg-muted pointer-coarse:size-11"
        >
          <span
            className="flex size-5 items-center justify-center rounded-full"
            style={{ backgroundColor: color }}
          >
            {color === value && (
              <Check aria-hidden className="size-3.5 text-white" strokeWidth={3} />
            )}
          </span>
        </button>
      ))}
    </div>
  );
}
