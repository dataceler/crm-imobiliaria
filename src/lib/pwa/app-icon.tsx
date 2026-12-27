// Marca do aplicativo instalável: fundo marinho de ponta a ponta e a casa no
// centro. O fundo cheio (sem cantos arredondados) é de propósito: o sistema do
// celular recorta o ícone no formato dele, e o desenho fica dentro da área
// segura (os 60% centrais).

export const APP_ICON_BACKGROUND = "#0B1B36";

export function AppIconArt({ size }: { size: number }) {
  const glyph = Math.round(size * 0.52);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: APP_ICON_BACKGROUND,
      }}
    >
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
        <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </svg>
    </div>
  );
}
