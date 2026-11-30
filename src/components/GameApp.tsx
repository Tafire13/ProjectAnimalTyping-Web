"use client";

import { useEffect } from "react";
import { useGameSocket } from "@/hooks/useGameSocket";
import { sound } from "@/lib/sound";
import { GameScreen } from "./GameScreen";
import { Lobby } from "./Lobby";
import { MainMenu } from "./MainMenu";
import { SfxButton } from "./SfxButton";
import { Toast } from "./Toast";

export default function GameApp() {
  const game = useGameSocket();

  useEffect(() => {
    const unlock = () => sound.unlock();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const showLobby =
    game.room &&
    (game.room.phase === "lobby" || game.room.phase === "starting");

  return (
    <div className="app-root">
      <div className="app-backdrop" aria-hidden="true">
        <div className="app-backdrop-image" />
        <div className="app-backdrop-wash" />
        <span className="ambient ambient-leaf-1">🍃</span>
        <span className="ambient ambient-leaf-2">🌿</span>
        <span className="ambient ambient-cloud-1">☁️</span>
        <span className="ambient ambient-cloud-2">☁️</span>
        <span className="ambient ambient-spark-1">✨</span>
        <span className="ambient ambient-spark-2">✨</span>
      </div>

      {!game.room && (
        <MainMenu
          connection={game.connection}
          onCreate={game.createRoom}
          onJoin={game.joinRoom}
          onRetry={game.retryConnection}
          rankedStatus={game.rankedStatus}
          rankedLeaderboard={game.rankedLeaderboard}
          onRankedSearch={game.startRankedSearch}
          onRankedCancel={game.cancelRankedSearch}
          onRankedStatus={game.requestRankedStatus}
          onRankedConfirm={game.confirmRankedMatch}
          onRankedLeaderboard={game.requestRankedLeaderboard}
          authUser={game.authUser}
          authError={game.authError}
          onRegister={game.register}
          onLogin={game.login}
          onLogout={game.logout}
          onRenameAccount={game.renameAccount}
        />
      )}

      {showLobby && game.room && (
        <Lobby
          room={game.room}
          selfId={game.selfId}
          isHost={game.isHost}
          authUser={game.authUser}
          onRenameAccount={game.renameAccount}
          onUpdateProfile={game.updateProfile}
          onSetDuration={game.setDuration}
          onStart={game.startGame}
          onLeave={game.leaveRoom}
        />
      )}

      {game.room && !showLobby && (
        <GameScreen
          room={game.room}
          selfId={game.selfId}
          isHost={game.isHost}
          event={game.event}
          feedback={game.feedback}
          onType={game.submitWord}
          onLeave={game.leaveRoom}
          onRestart={game.restartGame}
        />
      )}

      <Toast toast={game.toast} onClose={game.clearToast} />

      {game.connection !== "open" && (
        <div className="connection-overlay" role="status" aria-live="polite">
          <div className="connection-card glass-card">
            <span className="connection-spinner" aria-hidden="true">
              🐣
            </span>
            <strong>
              {game.connection === "connecting"
                ? "กำลังเชื่อมต่อเซิร์ฟเวอร์..."
                : "ขาดการเชื่อมต่อ"}
            </strong>
            <span className="connection-note">
              {game.connection === "connecting"
                ? "อีกสักครู่เดียวนะ"
                : "กำลังพยายามเชื่อมต่อใหม่โดยอัตโนมัติ"}
            </span>
            {game.connection === "closed" && (
              <SfxButton
                className="btn btn-primary btn-small"
                onClick={game.retryConnection}
              >
                ลองเชื่อมต่อใหม่
              </SfxButton>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
