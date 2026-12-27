"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import {
  MAX_PHOTOS_PER_PROPERTY,
  PHOTO_BUCKET,
  PHOTO_URL_TTL_SECONDS,
  photoPath,
  preparePhoto,
} from "@/lib/properties/photos";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface PhotoRow {
  id: string;
  storage_path: string;
  position: number;
  created_by: string | null;
}

interface PropertyPhotosProps {
  propertyId: string;
  canEdit: boolean;
  /** Falso: só apaga a foto que a própria pessoa enviou. */
  canDeleteAny: boolean;
  /** Avisa quem mostra a capa fora daqui que as fotos mudaram. */
  onChanged?: () => void;
}

/** Fotos do imóvel. A primeira é a capa. */
export function PropertyPhotos({ propertyId, canEdit, canDeleteAny, onChanged }: PropertyPhotosProps) {
  const t = useTranslations("Properties.photos");
  const supabase = useMemo(() => createClient(), []);
  const { accountId, user } = useAuth();
  const input = useRef<HTMLInputElement>(null);

  const [photos, setPhotos] = useState<PhotoRow[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(0);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("property_photos")
      .select("id, storage_path, position, created_by")
      .eq("property_id", propertyId)
      .order("position")
      .order("created_at");
    const rows = (data ?? []) as PhotoRow[];
    setPhotos(rows);
    if (rows.length > 0) {
      // Endereço assinado, que vence: a foto não tem link público.
      const { data: signed } = await supabase.storage
        .from(PHOTO_BUCKET)
        .createSignedUrls(
          rows.map((r) => r.storage_path),
          PHOTO_URL_TTL_SECONDS,
        );
      const next: Record<string, string> = {};
      for (const item of signed ?? []) {
        if (item.path && item.signedUrl) next[item.path] = item.signedUrl;
      }
      setUrls(next);
    }
    setLoading(false);
  }, [supabase, propertyId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleFiles(files: FileList | null) {
    if (!files || !accountId) return;
    const room = MAX_PHOTOS_PER_PROPERTY - photos.length;
    const chosen = Array.from(files).slice(0, Math.max(0, room));
    if (chosen.length < files.length) {
      toast.error(t("toastLimit", { max: MAX_PHOTOS_PER_PROPERTY }));
    }
    if (chosen.length === 0) return;

    setUploading(chosen.length);
    let position = photos.length ? Math.max(...photos.map((p) => p.position)) + 1 : 0;
    let failed = 0;
    for (const file of chosen) {
      try {
        const blob = await preparePhoto(file);
        const path = photoPath(accountId, propertyId, crypto.randomUUID());
        const { error: uploadError } = await supabase.storage
          .from(PHOTO_BUCKET)
          .upload(path, blob, { contentType: "image/jpeg" });
        if (uploadError) throw uploadError;
        const { error: rowError } = await supabase.from("property_photos").insert({
          account_id: accountId,
          property_id: propertyId,
          storage_path: path,
          position,
          created_by: user?.id ?? null,
        });
        if (rowError) {
          // Sem a linha a foto ficaria órfã no armazenamento.
          await supabase.storage.from(PHOTO_BUCKET).remove([path]);
          throw rowError;
        }
        position += 1;
      } catch {
        failed += 1;
      }
      setUploading((left) => left - 1);
    }
    setUploading(0);
    if (input.current) input.current.value = "";
    if (failed > 0) toast.error(t("toastUploadFailed", { count: failed }));
    await load();
    onChanged?.();
  }

  async function remove(photo: PhotoRow) {
    const { error } = await supabase.storage.from(PHOTO_BUCKET).remove([photo.storage_path]);
    if (error) {
      toast.error(t("toastDeleteFailed"));
      return;
    }
    await supabase.from("property_photos").delete().eq("id", photo.id);
    await load();
    onChanged?.();
  }

  async function makeCover(photo: PhotoRow) {
    // A capa vai para a posição 0 e as outras mantêm a ordem atrás dela.
    const reordered = [photo, ...photos.filter((p) => p.id !== photo.id)];
    await Promise.all(
      reordered.map((item, position) =>
        supabase.from("property_photos").update({ position }).eq("id", item.id),
      ),
    );
    await load();
    onChanged?.();
  }

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-hidden>
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="aspect-[4/3] animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => (
            // A capa ocupa a largura toda no celular e quatro casas no
            // computador: é ela que aparece na carteira.
            <li
              key={photo.id}
              className={cn("min-w-0", index === 0 && "col-span-2 sm:row-span-2")}
            >
              <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
                {urls[photo.storage_path] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={urls[photo.storage_path]}
                    alt={t("alt", { number: index + 1 })}
                    loading="lazy"
                    className="size-full object-cover"
                  />
                ) : null}
              </div>
              <div className="mt-1 flex min-h-9 items-center gap-1">
                {index === 0 ? (
                  <span className="mr-auto text-sm font-semibold text-foreground">
                    {t("cover")}
                  </span>
                ) : canEdit ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => makeCover(photo)}
                    className="-ml-2 mr-auto px-2 text-xs"
                  >
                    {t("makeCover")}
                  </Button>
                ) : null}
                {canEdit && (canDeleteAny || photo.created_by === user?.id) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => remove(photo)}
                    aria-label={t("delete")}
                    title={t("delete")}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-4" strokeWidth={1.8} />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => handleFiles(e.target.files)}
            className="peer sr-only"
            id={`photos-${propertyId}`}
          />
          <label
            htmlFor={`photos-${propertyId}`}
            className={cn(
              buttonVariants({ variant: "secondary" }),
              "cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-azul",
              uploading > 0 && "pointer-events-none opacity-60",
            )}
          >
            <ImagePlus className="size-4" strokeWidth={1.8} />
            <span aria-live="polite">
              {uploading > 0 ? t("uploading", { count: uploading }) : t("add")}
            </span>
          </label>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t("counter", { count: photos.length, max: MAX_PHOTOS_PER_PROPERTY })}
          </span>
        </div>
      )}
    </div>
  );
}
