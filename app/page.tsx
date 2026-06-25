"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type VideoItem = {
  videoId: string;
  description: string;
  createTime: number;
  publishedAt: string;
  durationSec: number;
  cover: string;
  filename: string;
  downloadUrl: string;
};

type Status = "pending" | "downloading" | "done" | "skipped" | "error";

type Row = {
  v: VideoItem;
  status: Status;
  progress: number;
  message?: string;
};

const DEFAULT_API =
  process.env.NEXT_PUBLIC_API_BASE ?? "https://4135-207-148-68-253.ngrok-free.app";

export default function Page() {
  const [apiBase, setApiBase] = useState(DEFAULT_API);
  const [username, setUsername] = useState("");
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [supported, setSupported] = useState(true);
  const [concurrency, setConcurrency] = useState(2);
  const [onlyNew, setOnlyNew] = useState(true);
  const [skipExisting, setSkipExisting] = useState(true);

  const [rows, setRows] = useState<Row[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<"idle" | "listing" | "downloading" | "done">("idle");
  const [notice, setNotice] = useState<{ kind: "info" | "error"; msg: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "showDirectoryPicker" in window);
    // Chỉ dùng giá trị user-override nếu nó được lưu trên đúng env hiện tại.
    // Khi NEXT_PUBLIC_API_BASE đổi → override cũ bị bỏ, env mới thắng.
    const savedFor = localStorage.getItem("tt:apiBaseFor");
    const saved = localStorage.getItem("tt:apiBase");
    if (saved && savedFor === DEFAULT_API) setApiBase(saved);
    else {
      localStorage.removeItem("tt:apiBase");
      localStorage.removeItem("tt:apiBaseFor");
    }
  }, []);

  useEffect(() => {
    if (apiBase === DEFAULT_API) {
      localStorage.removeItem("tt:apiBase");
      localStorage.removeItem("tt:apiBaseFor");
    } else {
      localStorage.setItem("tt:apiBase", apiBase);
      localStorage.setItem("tt:apiBaseFor", DEFAULT_API);
    }
  }, [apiBase]);

  const stats = useMemo(() => {
    const done = rows.filter((r) => r.status === "done").length;
    const err = rows.filter((r) => r.status === "error").length;
    const skip = rows.filter((r) => r.status === "skipped").length;
    return { done, err, skip, total: rows.length };
  }, [rows]);

  const log = (msg: string) =>
    setLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`].slice(-200));

  const pickFolder = async () => {
    if (!window.showDirectoryPicker) return;
    try {
      const h = await window.showDirectoryPicker({ id: "tiktok-downloads", mode: "readwrite" });
      setDirHandle(h);
      log(`Đã chọn folder: ${h.name}`);
    } catch (e: any) {
      if (e?.name !== "AbortError") log(`Lỗi pick folder: ${e?.message ?? e}`);
    }
  };

  const normalizeUsername = (raw: string) => {
    const t = raw.trim();
    const urlMatch = t.match(/tiktok\.com\/@([^/?#]+)/i);
    if (urlMatch) return urlMatch[1];
    return t.replace(/^@/, "");
  };

  const stop = () => {
    abortRef.current?.abort();
    setBusy(false);
    setPhase("idle");
    log("Đã dừng.");
  };

  const start = async () => {
    if (busy) return;
    const u = normalizeUsername(username);
    if (!u) {
      alert("Vui lòng nhập TikTok username");
      return;
    }
    if (!dirHandle) {
      alert("Vui lòng chọn folder để lưu video");
      return;
    }
    if (!supported) return;

    setBusy(true);
    setPhase("listing");
    setRows([]);
    setLogs([]);
    setNotice(null);
    abortRef.current = new AbortController();

    try {
      const sinceKey = `tt:lastVideoId:${u}`;
      const url = new URL(`${apiBase.replace(/\/$/, "")}/api/tiktok/${encodeURIComponent(u)}/videos`);
      if (onlyNew) {
        url.searchParams.set("sinceVideoId", localStorage.getItem(sinceKey) ?? "");
      }

      log(`Đang lấy danh sách video cho @${u}…`);
      const res = await fetch(url.toString(), {
        signal: abortRef.current.signal,
        headers: { "ngrok-skip-browser-warning": "true" },
      });
      if (!res.ok) throw new Error(`List failed: HTTP ${res.status}`);
      const data: {
        count: number;
        videos: VideoItem[];
        latestVideoId?: string | null;
        sinceVideoId?: string | null;
      } = await res.json();

      if (data.sinceVideoId) log(`BE đã filter từ sinceVideoId=${data.sinceVideoId}`);

      if (!data.videos?.length) {
        const msg = onlyNew && data.sinceVideoId
          ? "Đã đồng bộ, chưa có video mới kể từ lần tải gần nhất."
          : "Tài khoản này không có video nào.";
        setNotice({ kind: "info", msg });
        log(msg);
        setPhase("done");
        setBusy(false);
        return;
      }

      log(`Nhận được ${data.videos.length} video. Bắt đầu tải về folder "${dirHandle.name}"…`);
      const initialRows: Row[] = data.videos.map((v) => ({ v, status: "pending", progress: 0 }));
      setRows(initialRows);
      setPhase("downloading");

      let idx = 0;
      const worker = async () => {
        while (idx < data.videos.length) {
          const myIdx = idx++;
          const v = data.videos[myIdx];
          if (abortRef.current?.signal.aborted) return;

          if (skipExisting) {
            try {
              await dirHandle.getFileHandle(v.filename);
              setRows((rs) => {
                const copy = [...rs];
                copy[myIdx] = { ...copy[myIdx], status: "skipped", message: "đã tồn tại" };
                return copy;
              });
              continue;
            } catch {
              /* not exist → tải */
            }
          }

          setRows((rs) => {
            const copy = [...rs];
            copy[myIdx] = { ...copy[myIdx], status: "downloading", progress: 0 };
            return copy;
          });

          try {
            const resp = await fetch(v.downloadUrl, {
              signal: abortRef.current!.signal,
              headers: { "ngrok-skip-browser-warning": "true" },
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

            const total = Number(resp.headers.get("Content-Length") || 0);
            const fh = await dirHandle.getFileHandle(v.filename, { create: true });
            const writable = await fh.createWritable();

            if (resp.body && total > 0) {
              const reader = resp.body.getReader();
              let received = 0;
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                await writable.write(value);
                received += value.byteLength;
                const pct = Math.round((received / total) * 100);
                setRows((rs) => {
                  const copy = [...rs];
                  copy[myIdx] = { ...copy[myIdx], progress: pct };
                  return copy;
                });
              }
            } else if (resp.body) {
              await resp.body.pipeTo(writable as unknown as WritableStream<Uint8Array>);
            } else {
              await writable.write(await resp.blob());
            }
            await writable.close();

            setRows((rs) => {
              const copy = [...rs];
              copy[myIdx] = { ...copy[myIdx], status: "done", progress: 100 };
              return copy;
            });
          } catch (e: any) {
            setRows((rs) => {
              const copy = [...rs];
              copy[myIdx] = { ...copy[myIdx], status: "error", message: e?.message ?? "lỗi" };
              return copy;
            });
            log(`✗ ${v.filename}: ${e?.message ?? e}`);
          }
        }
      };

      const n = Math.max(1, Math.min(5, concurrency));
      await Promise.all(Array.from({ length: n }, worker));

      if (data.latestVideoId) localStorage.setItem(sinceKey, data.latestVideoId);
      log("Hoàn tất.");
      setPhase("done");
    } catch (e: any) {
      const msg = e?.message ?? String(e);
      setNotice({ kind: "error", msg: `Lỗi: ${msg}` });
      log(`Lỗi: ${msg}`);
      setPhase("idle");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen px-4 py-10 md:py-16">
      <div className="mx-auto max-w-5xl">
        <header className="mb-10 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-slate-300 backdrop-blur">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            File System Access API · Chrome / Edge
          </div>
          <h1 className="mt-4 text-4xl font-extrabold tracking-tight md:text-5xl">
            TikTok <span className="bg-gradient-to-r from-brand-500 to-fuchsia-400 bg-clip-text text-transparent">Downloader</span>
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm text-slate-400">
            Nhập username TikTok và chọn thư mục bạn muốn lưu. Video sẽ được tải thẳng vào folder đó —
            không qua trung gian, không zip thủ công.
          </p>
        </header>

        <section className="rounded-2xl border border-white/10 bg-ink-800/70 p-6 shadow-glow backdrop-blur md:p-8">
          {!supported && (
            <div className="mb-6 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              Trình duyệt của bạn không hỗ trợ File System Access API. Hãy mở bằng <b>Chrome</b>, <b>Edge</b> hoặc <b>Opera</b> (HTTPS hoặc localhost).
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-2">
            <Field label="TikTok username" hint="Có thể nhập @khaby.lame, khaby.lame hoặc link đầy đủ">
              <div className="flex items-center rounded-xl border border-white/10 bg-ink-700/70 focus-within:border-brand-500/60 focus-within:ring-2 focus-within:ring-brand-500/20">
                <span className="pl-4 text-slate-500">@</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="khaby.lame"
                  className="w-full bg-transparent px-2 py-3 text-base outline-none placeholder:text-slate-500"
                  disabled={busy}
                />
              </div>
            </Field>

            <Field label="Thư mục lưu" hint="Click chọn folder trên máy. Quyền chỉ áp dụng cho phiên này.">
              <button
                onClick={pickFolder}
                disabled={busy || !supported}
                className="group flex w-full items-center justify-between rounded-xl border border-white/10 bg-ink-700/70 px-4 py-3 text-left transition hover:border-brand-500/60 disabled:opacity-50"
              >
                <span className="flex items-center gap-3">
                  <FolderIcon />
                  <span className="truncate">
                    {dirHandle ? (
                      <span className="font-medium text-slate-100">{dirHandle.name}</span>
                    ) : (
                      <span className="text-slate-500">Chọn folder…</span>
                    )}
                  </span>
                </span>
                <span className="text-xs text-slate-400 group-hover:text-brand-500">
                  {dirHandle ? "Đổi" : "Browse"}
                </span>
              </button>
            </Field>
          </div>

          <details className="mt-6 rounded-xl border border-white/5 bg-ink-700/40 p-4 text-sm">
            <summary className="cursor-pointer select-none text-slate-300">Tùy chọn nâng cao</summary>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <Field
                label="API Base URL"
                hint={apiBase !== DEFAULT_API ? `Đang override env (${DEFAULT_API})` : "Từ NEXT_PUBLIC_API_BASE"}
              >
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={apiBase}
                    onChange={(e) => setApiBase(e.target.value)}
                    className="w-full rounded-lg border border-white/10 bg-ink-700/70 px-3 py-2 text-sm outline-none focus:border-brand-500/60"
                    disabled={busy}
                  />
                  {apiBase !== DEFAULT_API && (
                    <button
                      type="button"
                      onClick={() => setApiBase(DEFAULT_API)}
                      disabled={busy}
                      className="shrink-0 rounded-lg border border-white/10 px-3 text-xs text-slate-300 hover:border-brand-500/60"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </Field>
              <Field label={`Số luồng song song: ${concurrency}`} hint="Khuyến nghị ≤ 3 để tránh quá tải">
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="w-full accent-brand-500"
                  disabled={busy}
                />
              </Field>
              <div className="flex flex-col justify-center gap-2">
                <label className="flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={onlyNew}
                    onChange={(e) => setOnlyNew(e.target.checked)}
                    className="h-4 w-4 accent-brand-500"
                    disabled={busy}
                  />
                  Chỉ tải video mới (incremental)
                </label>
                <label className="flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={skipExisting}
                    onChange={(e) => setSkipExisting(e.target.checked)}
                    className="h-4 w-4 accent-brand-500"
                    disabled={busy}
                  />
                  Bỏ qua file đã tồn tại
                </label>
              </div>
            </div>
          </details>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {!busy ? (
              <button
                onClick={start}
                disabled={!supported}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-brand-500 to-fuchsia-500 px-6 py-3 font-semibold text-white shadow-glow transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <DownloadIcon />
                Bắt đầu tải
              </button>
            ) : (
              <button
                onClick={stop}
                className="inline-flex items-center gap-2 rounded-xl bg-ink-600 px-6 py-3 font-semibold text-white transition hover:bg-ink-500"
              >
                <StopIcon />
                Dừng
              </button>
            )}

            {rows.length > 0 && (
              <div className="ml-auto flex items-center gap-3 text-xs">
                <Badge tone="green">{stats.done} done</Badge>
                <Badge tone="slate">{stats.skip} skipped</Badge>
                <Badge tone="red">{stats.err} error</Badge>
                <Badge tone="brand">{stats.total} total</Badge>
              </div>
            )}
          </div>

          {phase !== "idle" && (
            <div className="mt-6 h-2 w-full overflow-hidden rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-500 to-fuchsia-500 transition-all"
                style={{
                  width: `${stats.total ? Math.round(((stats.done + stats.skip + stats.err) / stats.total) * 100) : (phase === "listing" ? 8 : 0)}%`,
                }}
              />
            </div>
          )}

          {notice && (
            <div
              className={`mt-6 flex items-start gap-3 rounded-xl border p-4 text-sm ${
                notice.kind === "info"
                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-100"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-100"
              }`}
            >
              <span className="mt-0.5">{notice.kind === "info" ? "ℹ️" : "⚠️"}</span>
              <div className="flex-1">{notice.msg}</div>
              <button
                onClick={() => setNotice(null)}
                className="text-xs text-slate-300 hover:text-white"
                aria-label="Đóng"
              >
                ✕
              </button>
            </div>
          )}
        </section>

        {rows.length > 0 && (
          <section className="mt-8 rounded-2xl border border-white/10 bg-ink-800/70 p-4 backdrop-blur md:p-6">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-slate-400">
              Danh sách video ({rows.length})
            </h2>
            <div className="max-h-[420px] overflow-y-auto scrollbar-thin">
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li
                    key={r.v.videoId}
                    className="flex items-center gap-3 rounded-xl border border-white/5 bg-ink-700/40 p-3"
                  >
                    <img
                      src={r.v.cover}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-14 w-10 flex-shrink-0 rounded-md object-cover"
                      onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{r.v.description || r.v.videoId}</div>
                      <div className="truncate text-xs text-slate-500">{r.v.filename}</div>
                      {r.status === "downloading" && (
                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/5">
                          <div className="h-full bg-brand-500 transition-all" style={{ width: `${r.progress}%` }} />
                        </div>
                      )}
                    </div>
                    <StatusPill row={r} />
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {logs.length > 0 && (
          <section className="mt-6 rounded-2xl border border-white/10 bg-ink-800/70 p-4 backdrop-blur md:p-6">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Log</h2>
            <pre className="max-h-60 overflow-y-auto scrollbar-thin whitespace-pre-wrap text-xs text-slate-400">
              {logs.join("\n")}
            </pre>
          </section>
        )}

        <footer className="mt-10 text-center text-xs text-slate-500">
          File ghi trực tiếp vào folder bạn chọn qua File System Access API · No upload, no middle storage
        </footer>
      </div>
    </main>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">{label}</div>
      {children}
      {hint && <div className="mt-1.5 text-xs text-slate-500">{hint}</div>}
    </label>
  );
}

function StatusPill({ row }: { row: Row }) {
  const map: Record<Status, { label: string; cls: string }> = {
    pending: { label: "Chờ", cls: "bg-slate-500/15 text-slate-300" },
    downloading: { label: `${row.progress}%`, cls: "bg-brand-500/15 text-brand-500" },
    done: { label: "✓ Done", cls: "bg-emerald-500/15 text-emerald-300" },
    skipped: { label: "Skipped", cls: "bg-slate-500/15 text-slate-400" },
    error: { label: row.message ? `✗ ${row.message}` : "Lỗi", cls: "bg-rose-500/15 text-rose-300" },
  };
  const it = map[row.status];
  return <span className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${it.cls}`}>{it.label}</span>;
}

function Badge({ tone, children }: { tone: "green" | "slate" | "red" | "brand"; children: React.ReactNode }) {
  const cls = {
    green: "bg-emerald-500/15 text-emerald-300",
    slate: "bg-slate-500/15 text-slate-300",
    red: "bg-rose-500/15 text-rose-300",
    brand: "bg-brand-500/15 text-brand-500",
  }[tone];
  return <span className={`rounded-full px-2.5 py-1 font-medium ${cls}`}>{children}</span>;
}

function FolderIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-brand-500">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}
function DownloadIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function StopIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}
