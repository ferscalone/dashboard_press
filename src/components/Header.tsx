import type { ConnStatus } from "../types";
import type { Theme } from "../hooks/useTheme";

const STATUS_TEXT: Record<ConnStatus, string> = {
  connected: "Подключено",
  http: "Телеметрия по HTTP",
  reconnecting: "Подключение…",
  disconnected: "Нет связи",
  forbidden: "Нет доступа к телеметрии",
  unauthorized: "Сессия TMVOS истекла",
};

interface Props {
  status: ConnStatus;
  theme: Theme;
  onToggleTheme: () => void;
}

export function Header({
  status,
  theme,
  onToggleTheme,
}: Props) {
  return (
    <header className="header">
      <div className="brand">
        <span>Дашборд</span>
      </div>

      <div className="spacer" />


      <button
        className="chip"
        onClick={onToggleTheme}
        title="Переключить тему"
        aria-label="Переключить тему"
      >
        {theme === "dark" ? "☀ Светлая" : "☾ Тёмная"}
      </button>

      <span className={`conn ${status}`}>
        <span className="dot" />
        <span className="conn-label">{STATUS_TEXT[status]}</span>
      </span>
    </header>
  );
}
