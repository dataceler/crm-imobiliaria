"use client";

import { useEffect } from "react";

/**
 * A pílula que desliza: em todo controle marcado com `data-pill-track` (o menu,
 * as abas), uma camada só fica atrás do item ativo e escorrega até o próximo
 * quando ele muda. A borda da frente sai primeiro e mais rápida; a de trás
 * alcança depois, e a pílula estica como uma gota. Só se mexe em resposta a
 * clique; com movimento reduzido, pula direto.
 *
 * Fica num componente único, montado na casca, para nenhuma tela precisar
 * saber dele: acha os controles pelo atributo e acompanha a troca do ativo.
 */
const TRACKS = "[data-pill-track]";
const ACTIVE =
  ':scope > [aria-current="page"], :scope > [data-active], :scope > [aria-pressed="true"], :scope > [aria-selected="true"]';
const LEAD = "360ms cubic-bezier(0.22, 1, 0.36, 1)";
const TRAIL = "550ms cubic-bezier(0.65, 0, 0.35, 1)";
const CROSS = "450ms cubic-bezier(0.65, 0, 0.35, 1)";

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

function place(track: HTMLElement) {
  const target = track.querySelector<HTMLElement>(ACTIVE);
  let pill = track.querySelector<HTMLElement>(":scope > .sliding-pill");
  if (!target) {
    if (pill) pill.style.opacity = "0";
    track.removeAttribute("data-pill");
    return;
  }
  const next: Box = {
    l: target.offsetLeft,
    t: target.offsetTop,
    r: track.clientWidth - (target.offsetLeft + target.offsetWidth),
    b: track.clientHeight - (target.offsetTop + target.offsetHeight),
  };
  let animate = true;
  if (!pill) {
    pill = document.createElement("span");
    pill.className = "sliding-pill";
    pill.setAttribute("aria-hidden", "true");
    const radius = track.dataset.pillRadius;
    if (radius) pill.style.borderRadius = radius;
    track.appendChild(pill);
    animate = false;
  }
  track.setAttribute("data-pill", "");
  const prev: Box | null = pill.dataset.box ? JSON.parse(pill.dataset.box) : null;
  const same =
    prev && prev.l === next.l && prev.t === next.t && prev.r === next.r && prev.b === next.b;
  if (same && pill.style.opacity === "1") return;
  const still =
    !animate || !prev || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) {
    pill.style.transition = "none";
  } else {
    const horizontal = Math.abs(next.l - prev.l) >= Math.abs(next.t - prev.t);
    const forward = horizontal ? next.l > prev.l : next.t > prev.t;
    const [start, end] = horizontal ? ["left", "right"] : ["top", "bottom"];
    const [c1, c2] = horizontal ? ["top", "bottom"] : ["left", "right"];
    const lead = forward ? end : start;
    const trail = forward ? start : end;
    pill.style.transition = `${lead} ${LEAD}, ${trail} ${TRAIL}, ${c1} ${CROSS}, ${c2} ${CROSS}, opacity 150ms`;
  }
  pill.style.left = `${next.l}px`;
  pill.style.top = `${next.t}px`;
  pill.style.right = `${next.r}px`;
  pill.style.bottom = `${next.b}px`;
  pill.style.opacity = "1";
  pill.dataset.box = JSON.stringify(next);
  if (still) {
    // Força o layout antes de religar a transição.
    void pill.offsetWidth;
    pill.style.transition = "";
  }
}

export function SlidingPill() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new WeakSet<HTMLElement>();
    const resize = new ResizeObserver(() => all());
    const all = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        document.querySelectorAll<HTMLElement>(TRACKS).forEach((track) => {
          if (!seen.has(track)) {
            seen.add(track);
            resize.observe(track);
          }
          place(track);
        });
      }, 16);
    };
    all();
    const isPill = (node: Node) =>
      (node as HTMLElement).classList?.contains("sliding-pill") ?? false;
    // Ignora as mudanças que a própria pílula provoca.
    const fromPill = (m: MutationRecord) =>
      isPill(m.target) ||
      (m.type === "childList" &&
        m.removedNodes.length === 0 &&
        m.addedNodes.length > 0 &&
        [...m.addedNodes].every(isPill));
    const observer = new MutationObserver((records) => {
      if (!records.every(fromPill)) all();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-current", "data-active", "aria-pressed", "aria-selected"],
    });
    window.addEventListener("resize", all);
    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("resize", all);
      clearTimeout(timer);
    };
  }, []);
  return null;
}
