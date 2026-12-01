"use client";

import { useState } from "react";
import type { Progress } from "@/game/progress";
import { VAULT_GAME_COUNT } from "@/game/data/vaultMeta.generated";
import { FREE_VAULT_DAYS, FREE_VAULT_GAMES, UNLIMITED, vaultGameOpen, vaultOpen } from "@/game/rules/plans";
import { dayStart, formatChallengeNumber } from "@/game/rules/schedule";
import { sfx } from "@/audio/sfx";
import { ScreenFrame } from "./ScreenFrame";

export function VaultScreen(props: {
  progress: Progress;
  unlimited: boolean;
  today: number;
  onBack: () => void;
  onPlay: (game: number) => void;
  onPlayDay: (day: number) => void;
  onUnlock: () => Promise<void>;
}) {
  const games = Array.from({ length: VAULT_GAME_COUNT }, (_, i) => i + 1);
  // every past daily dig, yesterday first, so the Vault grows each day
  const days = Array.from({ length: Math.max(0, props.today - 1) }, (_, i) => props.today - 1 - i);
  const locked = games.filter((g) => !vaultGameOpen(g, props.unlimited)).length + days.filter((d) => !vaultOpen(d, props.today, props.unlimited)).length;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [agreed, setAgreed] = useState(false);

  const unlock = async () => {
    sfx.button();
    if (!agreed) {
      setErr("Tick the box above the button first.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await props.onUnlock();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't open checkout.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="The Vault" onBack={props.onBack}>
      <p className="note">Bonus digs, three levels each. Prompts stay hidden until you dig them. Unranked, so replay as often as you like.</p>
      {props.unlimited ? (
        <p className="note unlimited-badge">Digly Unlimited: every door is open.</p>
      ) : (
        <div className="unlock-card px dark">
          <div>
            <div className="t">{UNLIMITED.name}</div>
            <div className="d">
              Open every past dig and every Vault game, and replay any of them as often as you like. One payment of {UNLIMITED.label}, kept on this account.
              {locked > 0 ? ` ${locked} sealed dig${locked === 1 ? "" : "s"} waiting.` : ""}
            </div>
          </div>
          <label className="agree">
            <input type="checkbox" checked={agreed} onChange={(e) => (setAgreed(e.target.checked), setErr(""))} />
            <span>
              I understand this {UNLIMITED.label} purchase is final and can&apos;t be refunded, and that it stays with this account only.{" "}
              <a href="/terms#unlimited" target="_blank" rel="noopener">
                Purchase terms
              </a>
            </span>
          </label>
          <button className="btn btn-y" onClick={unlock} disabled={busy || !agreed}>
            {busy ? "…" : `Unlock for ${UNLIMITED.label}`}
          </button>
          {err && (
            <div role="alert" style={{ fontSize: 14, fontWeight: 700, color: "#ffb4a8" }}>
              {err}
            </div>
          )}
          <div className="fine" style={{ color: "#cdb68b", margin: 0 }}>
            Free: the last {FREE_VAULT_DAYS} days and Vault games 1 to {FREE_VAULT_GAMES}. Paid securely through Stripe. All sales are final.
          </div>
        </div>
      )}
      {days.length > 0 && (
        <>
          <p className="label tier-head">Past digs</p>
          <div className="vault-grid">
            {days.map((d) => {
              const rec = props.progress.ranked[d];
              const best = Math.max(rec?.score ?? 0, props.progress.practiceBest[d] ?? 0);
              const open = vaultOpen(d, props.today, props.unlimited);
              // shown once you've dug that day, here or ranked
              const titles = rec?.result?.levels.map((l) => l.challenge.title) ?? props.progress.practiceTitles?.[d] ?? [];
              const date = new Date(dayStart(d)).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
              return (
                <button
                  key={`d${d}`}
                  className={`room px dark ${open ? "" : "locked"}`}
                  onClick={() => {
                    if (!open) return void unlock();
                    sfx.button();
                    props.onPlayDay(d);
                  }}
                  aria-label={`Daily Dig ${d}, ${date}, ${titles.length ? titles.join(", ") : "prompts hidden until you dig"}. ${best ? `Best ${best}.` : ""} ${open ? "Dig." : "Needs Digly Unlimited."}`}
                >
                  <span className="num">{formatChallengeNumber(d)}</span>
                  <span className="cat">
                    {[1, 2, 3].map((l) => (
                      <span key={l} style={{ display: "block" }}>
                        {l}. {titles[l - 1] ?? "? ? ?"}
                      </span>
                    ))}
                  </span>
                  <span className="date">{d === props.today - 1 ? "Yesterday" : date}</span>
                  <span className="status">
                    <span>{best ? `Best ${best}` : "Not dug"}</span>
                    <span className="go">{open ? "Dig" : "🔒"}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="label tier-head">Vault games</p>
        </>
      )}
      <div className="vault-grid">
        {games.map((g) => {
          const best = props.progress.vaultBest?.[g] ?? 0;
          const open = vaultGameOpen(g, props.unlimited);
          // prompts you've dug are remembered on this device; the rest stay sealed
          const titles = props.progress.vaultTitles?.[g] ?? [];
          return (
            <button
              key={g}
              className={`room px dark ${open ? "" : "locked"}`}
              onClick={() => {
                if (!open) return void unlock();
                sfx.button();
                props.onPlay(g);
              }}
              aria-label={`Vault game ${g}, ${titles.length ? titles.join(", ") : "prompts hidden until you dig"}. ${best ? `Best ${best}.` : ""} ${open ? "Dig." : "Needs Digly Unlimited."}`}
            >
              <span className="num">#{g}</span>
              <span className="cat">
                {[1, 2, 3].map((l) => (
                  <span key={l} style={{ display: "block" }}>
                    {l}. {titles[l - 1] ?? "? ? ?"}
                  </span>
                ))}
              </span>
              <span className="date">Vault game</span>
              <span className="status">
                <span>{best ? `Best ${best}` : "Sealed"}</span>
                <span className="go">{open ? "Dig" : "🔒"}</span>
              </span>
            </button>
          );
        })}
      </div>
    </ScreenFrame>
  );
}
