import { useCallback, useEffect, useState } from "react";
import { Files, PanelRightClose, SlidersHorizontal, X } from "lucide-react";
import { SHORTCUTS } from "../../lib/shortcuts.js";
import { Segmented } from "../ui/Segmented.jsx";
import { iconBtn } from "../ui/styles.js";
import { cn } from "../ui/cn.js";
import { SourcesPanel } from "../sources/SourcesPanel.jsx";
import { ParamsPanel } from "../params/ParamsPanel.jsx";

export function RightPanel({
  chat,
  tab,
  onTabChange,
  onChatUpdated,
  onSourcesChanged,
  onSourceList,
  onClose,
  onCollapse,
  catalog,
  onOpenProviders,
}) {
  const [dirty, setDirty] = useState(false);
  const [count, setCount] = useState(chat?.source_count ?? 0);

  useEffect(() => {
    setCount(chat?.source_count ?? 0);
    setDirty(false);
  }, [chat?.id, chat?.source_count]);

  const onListChange = useCallback(
    (chatId, list) => {
      setCount(list.length);
      onSourceList?.(chatId, list);
    },
    [onSourceList],
  );
  const onDirtyChange = useCallback((d) => setDirty(d), []);

  const options = [
    {
      value: "sources",
      label: "Fuentes",
      icon: Files,
      badge: (
        <span className="ml-0.5 rounded-full bg-tint/[0.07] px-1.5 text-2xs text-muted tabular">{count}</span>
      ),
    },
    {
      value: "params",
      label: "Parámetros",
      icon: SlidersHorizontal,
      badge: dirty ? (
        <span className="ml-0.5 size-1.5 rounded-full bg-uv" role="img" aria-label="cambios sin guardar" />
      ) : null,
    },
  ];

  return (
    <div className="flex h-full w-full flex-col border-l border-line bg-deep">
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-line px-3 sm:px-4">
        <Segmented
          variant="tabs"
          idPrefix="panel"
          label="Panel del chat"
          value={tab}
          onChange={onTabChange}
          options={options}
          className="flex-1"
        />
        {onClose && (
          <button type="button" onClick={onClose} className={cn(iconBtn, "xl:hidden")} aria-label="Cerrar panel">
            <X className="size-[18px]" />
          </button>
        )}
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className={iconBtn}
            aria-label="Ocultar fuentes y parámetros"
            title={`Ocultar fuentes y parámetros (${SHORTCUTS.toggleRight})`}
          >
            <PanelRightClose className="size-[18px]" />
          </button>
        )}
      </div>

      {!chat ? (
        <p className="m-5 rounded-xl border border-line px-4 py-5 text-center text-[13px] leading-relaxed text-faint">
          Crea o selecciona un chat para gestionar sus fuentes y parámetros.
        </p>
      ) : (
        <>
          <div
            role="tabpanel"
            id="panel-panel-sources"
            aria-labelledby="panel-tab-sources"
            hidden={tab !== "sources"}
            className="min-h-0 flex-1 overflow-y-auto scroll-thin"
          >
            <SourcesPanel key={chat.id} chat={chat} onSourcesChanged={onSourcesChanged} onListChange={onListChange} />
          </div>
          <div
            role="tabpanel"
            id="panel-panel-params"
            aria-labelledby="panel-tab-params"
            hidden={tab !== "params"}
            className="min-h-0 flex-1"
          >
            <ParamsPanel
              key={chat.id}
              chat={chat}
              onChatUpdated={onChatUpdated}
              onDirtyChange={onDirtyChange}
              catalog={catalog}
              onOpenProviders={onOpenProviders}
            />
          </div>
        </>
      )}
    </div>
  );
}
