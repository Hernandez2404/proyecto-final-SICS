// Atajos de teclado de la interfaz. Se muestran con los nombres de tecla de cada sistema.
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export const SHORTCUTS = {
  toggleLeft: isMac ? "⌘B" : "Ctrl+B",
  toggleRight: isMac ? "⌘⌥B" : "Ctrl+Alt+B",
};

// Ctrl/Cmd+B: panel izquierdo. Ctrl/Cmd+Alt+B: panel derecho (como en VS Code).
// Se usa e.code para que funcione con cualquier distribucion de teclado.
export function matchPanelShortcut(e) {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.code !== "KeyB") return null;
  return e.altKey ? "right" : "left";
}
