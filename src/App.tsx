import { useCallback, useEffect, useRef, useState } from "react";
import { INSTALLATION } from "./config";
import { useStandAccess } from "./hooks/useStandAccess";
import { useStand, type LogEntry } from "./hooks/useStand";
import { useTheme } from "./hooks/useTheme";
import { useCalib } from "./hooks/useCalib";
import { useCoordinator } from "./coord/useCoordinator";
import type { Command } from "./types";
import { Header } from "./components/Header";
import { LockBar } from "./components/LockBar";
import { Toasts } from "./components/Toasts";
import { LogArchive } from "./components/LogArchive";
import { ControlsCard } from "./components/ControlsCard";
import { StatusCard } from "./components/StatusCard";
import { ForceCard } from "./components/ForceCard";
import { TargetRangeCard } from "./components/TargetRangeCard";
import { ForceChart } from "./components/ForceChart";
import { EventLog } from "./components/EventLog";
import { CalibLoginDialog, CalibrationCard } from "./components/CalibrationCard";

export default function App() {
  const { theme, toggle } = useTheme();
  const host = INSTALLATION;
  const access = useStandAccess();
  const [archiveOpen, setArchiveOpen] = useState(false);

  // Канал управления + серверный журнал. Записи общего журнала (кто что сделал)
  // попадают в экранный журнал через noteRef - useStand создаётся ниже.
  const noteRef = useRef<(kind: LogEntry["kind"], text: string) => void>(() => {});
  const coord = useCoordinator(host, (kind, text) => noteRef.current(kind, text), access.login, access.coordinator);
  const { status, telemetry, hasFreshTelemetry, history, log, send, sendConfig, note } = useStand(host);
  noteRef.current = note;

  // Истинно, пока карточка target/range держит правки, ещё не применённые к стенду.
  // Блокирует SEEK-в-HOLD, чтобы повторный поиск не нацелился на значение, которое
  // оператор ввёл, но не отправил. Сбрасывается при смене host: TargetRangeCard
  // перемонтируется (key={host}) и теряет собственный dirty-ref, поэтому это
  // зеркало на уровне App тоже нужно очищать здесь.
  const [configDirty, setConfigDirty] = useState(false);

  // Связь этой панели со стендом - в серверный журнал (диагностика «у кого не
  // подключалось»).
  const { reportConn, reportCmd, reportConfig } = coord;
  const connected = status === "connected" || status === "http";
  let gate = coord.gate;
  if (!access.canWrite) {
    gate = { ...gate, allowed: false, reason: "Нет разрешения на управление" };
  } else if (status === "forbidden") {
    gate = { ...gate, allowed: false, reason: "Нет разрешения TMVOS на просмотр телеметрии" };
  } else if (status === "unauthorized") {
    gate = { ...gate, allowed: false, reason: "Сессия TMVOS истекла" };
  } else if (!connected) {
    gate = { ...gate, allowed: false, reason: "Нет связи со стендом" };
  }
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connected !== wasConnected.current) {
      wasConnected.current = connected;
      reportConn(connected);
    }
  }, [connected, reportConn]);

  // Команды и параметры уходят на стенд только от владельца канала; каждое
  // действие пишется в серверный журнал и продлевает владение.
  const guardedSend = useCallback(
    (cmd: Command) => {
      if (!gate.allowed || !access.canCommand(cmd)) return;
      if (cmd !== "stop" && !window.confirm("Отправить команду «" + cmd + "»?")) return;
      if (!hasFreshTelemetry()) return;
      send(cmd);
      reportCmd(`команда ${cmd.toUpperCase()}`);
    },
    [gate.allowed, access.canCommand, hasFreshTelemetry, send, reportCmd],
  );

  const guardedConfig = useCallback(
    async (target: number, min: number, max: number) => {
      if (!gate.allowed || !access.has("parameters") || !window.confirm("Применить параметры стенда?")) return null;
      if (!hasFreshTelemetry()) return null;
      const res = await sendConfig(target, min, max);
      reportConfig(
        !!res?.applied,
        res?.applied
          ? `параметры применены: target=${res.applied.target} min=${res.applied.min} max=${res.applied.max}`
          : `параметры отклонены стендом (target=${target} min=${min} max=${max}): ${res?.error ?? "нет ответа"}${res?.detail ? ` - ${res.detail}` : ""}`,
      );
      return res;
    },
    [gate.allowed, access.has, hasFreshTelemetry, sendConfig, reportConfig],
  );

  const state = telemetry?.state ?? null;

  // ── Калибровка нуля кулачков: вход по логину/паролю (проверяет прошивка) ──────
  const calib = useCalib(
    host,
    useCallback((text: string, isError?: boolean) => note(isError ? "error" : "cmd", text), [note]),
    hasFreshTelemetry,
  );
  const calibrationGate = access.has("configuration")
    ? gate
    : { ...gate, allowed: false, reason: "Нет разрешения TMVOS на калибровку" };
  const [loginOpen, setLoginOpen] = useState(false);
  const calibrationAccess = useRef({ gate: calibrationGate, state });
  calibrationAccess.current = { gate: calibrationGate, state };
  // Окно входа не переживает потерю права управления.
  useEffect(() => {
    if (!calibrationGate.allowed) setLoginOpen(false);
  }, [calibrationGate.allowed]);

  const openCalibration = () => {
    if (calibrationGate.allowed) setLoginOpen(true);
  };
  const calibrationBlockReason = () => {
    const current = calibrationAccess.current;
    if (!current.gate.allowed) return current.gate.reason;
    if (!hasFreshTelemetry()) return "Нет связи со стендом";
    if (current.state !== "IDLE" && current.state !== "ERROR" && current.state !== "CALIBRATE") {
      return "Вход в калибровку доступен в ожидании или при аварии";
    }
    return null;
  };
  const submitCalibration = async (user: string, password: string): Promise<string | null> => {
    const blocked = calibrationBlockReason();
    if (blocked) return blocked;
    const login = await calib.login(user, password);
    if (!login.ok) return login.error ?? "Ошибка входа в калибровку";

    // Пока проверялся пароль, могли измениться владелец канала и состояние стенда.
    const changed = calibrationBlockReason();
    if (changed) {
      calib.logout();
      return changed;
    }
    if (calibrationAccess.current.state !== "CALIBRATE") {
      const entry = await calib.act("enter");
      if (!entry.ok) {
        calib.logout();
        return entry.error ?? "Стенд отклонил вход в калибровку";
      }
    }
    reportCmd(`калибровка: вход (${user})`);
    setLoginOpen(false);
    return null;
  };
  // Выход из режима калибровки (сохранение, отмена, бездействие) завершает сессию:
  // следующая калибровка снова потребует логин и пароль.
  const prevState = useRef(state);
  useEffect(() => {
    if (state === null) return;
    if (prevState.current === "CALIBRATE" && state !== "CALIBRATE" && calib.loggedIn) {
      calib.logout();
    }
    prevState.current = state;
  }, [state, calib]);

  return (
    <div className="app">
      <Header
        status={status}
        theme={theme}
        onToggleTheme={toggle}
      />

      <div className="grid">
        {/* Ряд 0: канал управления - кто управляет стендом */}
        {access.canWrite && <LockBar coord={coord} />}

        {/* Ряд 1: статус, усилие */}
        <StatusCard telemetry={telemetry} />
        <ForceCard telemetry={telemetry} />

        {/* Ряд 2: управление, target/range */}
        {/* Ряд 1б: панель калибровки нуля кулачков - только в режиме калибровки */}
        {state === "CALIBRATE" && (
          <CalibrationCard
            telemetry={telemetry}
            calib={calib}
            gate={calibrationGate}
            onOpenLogin={openCalibration}
            onStop={() => guardedSend("stop")}
            onReport={reportCmd}
          />
        )}

        <ControlsCard
          state={state}
          onCommand={guardedSend}
          telemetry={telemetry}
          configDirty={configDirty}
          gate={gate}
          calibrationGate={calibrationGate}
          onCalibrate={openCalibration}
        />
        {/* key={host}: перемонтирование при смене стенда, чтобы карточка конфигурации
            заново взяла начальные значения из телеметрии нового стенда, а не держала
            значения старого. */}
        <TargetRangeCard
          key={host}
          telemetry={telemetry}
          onApply={guardedConfig}
          onDirtyChange={setConfigDirty}
          gate={gate}
        />

        {/* Ряд 3: график, во всю ширину */}
        <ForceChart history={history} target={telemetry?.target_kg ?? null} theme={theme} />

        {/* Ряд 4: журнал, во всю ширину */}
        <EventLog
          log={log}
          actions={
            <button className="chip small" onClick={() => setArchiveOpen(true)}>
              Архив журналов
            </button>
          }
        />
      </div>

      {archiveOpen && <LogArchive onClose={() => setArchiveOpen(false)} />}
      {loginOpen && (
        <CalibLoginDialog onClose={() => setLoginOpen(false)} onLogin={submitCalibration} />
      )}
      <Toasts toasts={coord.toasts} onDismiss={coord.dismissToast} />
    </div>
  );
}
