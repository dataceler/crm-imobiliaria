"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { SwitchRow } from "@/components/leads/lead-ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { KNOWN_LEAD_SOURCES } from "@/lib/leads/sources";
import { createClient } from "@/lib/supabase/client";
import type { Property } from "@/types";

type PropertyOption = Pick<Property, "id" | "code" | "title">;

interface NewLeadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}

// Origens que fazem sentido no cadastro à mão.
const MANUAL_SOURCES = KNOWN_LEAD_SOURCES.filter((s) => s !== "whatsapp");

export function NewLeadDialog({ open, onOpenChange, onCreated }: NewLeadDialogProps) {
  const t = useTranslations("Leads.newLead");
  const tSource = useTranslations("Leads.sources");
  const supabase = createClient();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [source, setSource] = useState("telefone");
  const [propertyId, setPropertyId] = useState("");
  const [message, setMessage] = useState("");
  const [keepForMe, setKeepForMe] = useState(false);
  const [properties, setProperties] = useState<PropertyOption[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setPhone("");
    setEmail("");
    setSource("telefone");
    setPropertyId("");
    setMessage("");
    setKeepForMe(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("properties")
        .select("id, code, title")
        .order("code")
        .limit(1000);
      if (!cancelled) setProperties((data ?? []) as PropertyOption[]);
    })();
    return () => {
      cancelled = true;
    };
    // O cliente do Supabase é estável durante a vida do componente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!phone.trim() && !email.trim()) {
      toast.error(t("toastContactRequired"));
      return;
    }
    setSaving(true);
    const response = await fetch("/api/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        phone,
        email,
        source,
        message,
        property_id: propertyId || null,
        keep_for_me: keepForMe,
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      status?: string;
      error?: string;
      distribution?: { status?: string } | null;
    } | null;
    setSaving(false);

    if (!response.ok || !body) {
      toast.error(
        body?.error === "invalid_phone"
          ? t("toastInvalidPhone")
          : body?.error === "missing_contact"
            ? t("toastContactRequired")
            : t("toastFailed"),
      );
      return;
    }

    if (body.status === "duplicate") {
      toast.success(t("toastDuplicate"));
    } else if (keepForMe) {
      toast.success(t("toastKept"));
    } else if (body.distribution?.status === "assigned") {
      toast.success(t("toastAssigned"));
    } else if (body.distribution?.status === "pool") {
      toast.success(t("toastPool"));
    } else {
      toast.success(t("toastCreated"));
    }
    onOpenChange(false);
    onCreated();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="lead-name" className="text-xs text-muted-foreground">
              {t("name")}
            </Label>
            <Input
              id="lead-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="lead-phone" className="text-xs text-muted-foreground">
                {t("phone")}
              </Label>
              <Input
                id="lead-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(61) 99999-8888"
                inputMode="tel"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-email" className="text-xs text-muted-foreground">
                {t("email")}
              </Label>
              <Input
                id="lead-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">{t("contactHint")}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="lead-property" className="text-xs text-muted-foreground">
                {t("property")}
              </Label>
              <select
                id="lead-property"
                value={propertyId}
                onChange={(e) => setPropertyId(e.target.value)}
                className="field field-select w-full"
              >
                <option value="">{t("propertyNone")}</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title ? `${p.code} · ${p.title}` : p.code}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lead-source" className="text-xs text-muted-foreground">
                {t("source")}
              </Label>
              <select
                id="lead-source"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                className="field field-select w-full"
              >
                {MANUAL_SOURCES.map((value) => (
                  <option key={value} value={value}>
                    {tSource(value)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="lead-message" className="text-xs text-muted-foreground">
              {t("message")}
            </Label>
            <Textarea
              id="lead-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t("messagePlaceholder")}
              className="min-h-20"
            />
          </div>
          <SwitchRow
            className="border-t border-hairline px-0 pb-0 pt-4"
            label={t("keepForMe")}
            hint={t("keepForMeHint")}
            checked={keepForMe}
            onCheckedChange={setKeepForMe}
          />

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? t("saving") : t("create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
