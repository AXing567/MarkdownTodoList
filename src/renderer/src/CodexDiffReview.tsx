import {
  ChevronDown,
  FileCode2,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Trash2
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type {
  CodexDiffFile,
  CodexDiffLine,
  CodexReviewComment,
  CodexRunReview,
  CodexRunnerApi
} from "../../shared/codexRunner";

type CodexDiffReviewProps = {
  runnerApi: CodexRunnerApi;
  runId: string;
  onCommentsChange: (runId: string, comments: CodexReviewComment[]) => void;
  onError: (error: unknown) => void;
};

type DraftLocation = {
  filePath: string;
  side: "old" | "new";
  line: number;
};

export function CodexDiffReview({
  runnerApi,
  runId,
  onCommentsChange,
  onError
}: CodexDiffReviewProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<CodexRunReview | null>(null);
  const [selectedPath, setSelectedPath] = useState("");
  const [loading, setLoading] = useState(false);
  const [draftLocation, setDraftLocation] = useState<DraftLocation | null>(null);
  const [draftBody, setDraftBody] = useState("");
  const [busyComment, setBusyComment] = useState(false);
  const activeRunIdRef = useRef(runId);

  useEffect(() => {
    activeRunIdRef.current = runId;
    setOpen(false);
    setReview(null);
    setSelectedPath("");
    setLoading(false);
    setDraftLocation(null);
    setDraftBody("");
    setBusyComment(false);
  }, [runId]);

  const selectedFile = useMemo(
    () => review?.files.find((file) => file.path === selectedPath) ?? review?.files[0] ?? null,
    [review, selectedPath]
  );

  async function loadReview(): Promise<void> {
    setLoading(true);
    try {
      const next = await runnerApi.getReview(runId);
      if (activeRunIdRef.current !== runId) return;
      setReview(next);
      setSelectedPath((current) =>
        next.files.some((file) => file.path === current) ? current : next.files[0]?.path ?? ""
      );
      onCommentsChange(runId, next.comments);
    } catch (error) {
      if (activeRunIdRef.current === runId) onError(error);
    } finally {
      if (activeRunIdRef.current === runId) setLoading(false);
    }
  }

  async function addComment(): Promise<void> {
    if (!draftLocation || !draftBody.trim() || busyComment) return;
    setBusyComment(true);
    try {
      const comments = await runnerApi.addReviewComment({
        runId,
        ...draftLocation,
        body: draftBody.trim()
      });
      if (activeRunIdRef.current !== runId) return;
      setReview((current) => current ? { ...current, comments } : current);
      onCommentsChange(runId, comments);
      setDraftLocation(null);
      setDraftBody("");
    } catch (error) {
      if (activeRunIdRef.current === runId) onError(error);
    } finally {
      if (activeRunIdRef.current === runId) setBusyComment(false);
    }
  }

  async function removeComment(commentId: string): Promise<void> {
    if (busyComment) return;
    setBusyComment(true);
    try {
      const comments = await runnerApi.removeReviewComment({ runId, commentId });
      if (activeRunIdRef.current !== runId) return;
      setReview((current) => current ? { ...current, comments } : current);
      onCommentsChange(runId, comments);
    } catch (error) {
      if (activeRunIdRef.current === runId) onError(error);
    } finally {
      if (activeRunIdRef.current === runId) setBusyComment(false);
    }
  }

  return (
    <section className={`codex-diff-review${open ? " open" : ""}`}>
      <button
        className="codex-diff-toggle"
        type="button"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && !review && !loading) void loadReview();
        }}
      >
        <FileCode2 size={16} />
        <span>
          <strong>代码改动</strong>
          <small>{review ? `${review.files.length} 个文件 · ${review.comments.length} 条批注` : "本机 Diff 与行级批注"}</small>
        </span>
        {loading ? <Loader2 className="spin" size={16} /> : <ChevronDown size={16} />}
      </button>
      {open ? (
        <div className="codex-diff-body">
          {review ? (
            <>
              <div className="codex-diff-toolbar">
                <span>{review.truncated ? "部分大型改动已截断" : "显示已提交的本地改动"}</span>
                <button
                  className="icon-button"
                  type="button"
                  title="刷新代码改动"
                  aria-label="刷新代码改动"
                  disabled={loading}
                  onClick={() => void loadReview()}
                >
                  <RefreshCw size={14} />
                </button>
              </div>
              <div className="codex-diff-layout">
                <nav className="codex-diff-files" aria-label="变更文件">
                  {review.files.map((file) => (
                    <button
                      type="button"
                      className={file.path === selectedFile?.path ? "active" : ""}
                      aria-current={file.path === selectedFile?.path ? "true" : undefined}
                      key={`${file.oldPath ?? ""}:${file.path}`}
                      onClick={() => {
                        setSelectedPath(file.path);
                        setDraftLocation(null);
                        setDraftBody("");
                      }}
                    >
                      <span>{statusLabel(file.status)}</span>
                      <strong>{file.path}</strong>
                      <small>+{file.additions} −{file.deletions}</small>
                    </button>
                  ))}
                </nav>
                <div className="codex-diff-pane">
                  {selectedFile ? (
                    <DiffFileView
                      file={selectedFile}
                      comments={review.comments.filter((item) => item.filePath === selectedFile.path)}
                      draftLocation={draftLocation}
                      draftBody={draftBody}
                      busy={busyComment}
                      onOpenDraft={(location) => {
                        setDraftLocation(location);
                        setDraftBody("");
                      }}
                      onDraftBodyChange={setDraftBody}
                      onAddComment={() => void addComment()}
                      onCancelDraft={() => {
                        setDraftLocation(null);
                        setDraftBody("");
                      }}
                      onRemoveComment={(commentId) => void removeComment(commentId)}
                    />
                  ) : <div className="codex-diff-empty">本次没有文本代码改动</div>}
                </div>
              </div>
            </>
          ) : loading ? (
            <div className="codex-diff-empty"><Loader2 className="spin" size={18} />正在读取本地改动</div>
          ) : (
            <button className="secondary" type="button" onClick={() => void loadReview()}>
              <RefreshCw size={15} />重新读取
            </button>
          )}
        </div>
      ) : null}
    </section>
  );
}

type DiffFileViewProps = {
  file: CodexDiffFile;
  comments: CodexReviewComment[];
  draftLocation: DraftLocation | null;
  draftBody: string;
  busy: boolean;
  onOpenDraft: (location: DraftLocation) => void;
  onDraftBodyChange: (body: string) => void;
  onAddComment: () => void;
  onCancelDraft: () => void;
  onRemoveComment: (commentId: string) => void;
};

function DiffFileView(props: DiffFileViewProps): ReactElement {
  const { file } = props;
  if (file.binary) return <div className="codex-diff-empty">二进制文件已变更，无法逐行预览</div>;
  if (file.hunks.length === 0) {
    return <div className="codex-diff-empty">{file.truncated ? "此文件改动过大，已省略正文" : "没有可显示的文本差异"}</div>;
  }
  return (
    <div className="codex-diff-code" role="list" aria-label={`${file.path} 代码改动`}>
      {file.hunks.map((hunk, hunkIndex) => (
        <div className="codex-diff-hunk" key={`${hunk.header}:${hunkIndex}`}>
          <div className="codex-diff-hunk-header">{hunk.header}</div>
          {hunk.lines.map((line, lineIndex) => (
            <DiffLineRow
              {...props}
              line={line}
              key={`${hunkIndex}:${lineIndex}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function DiffLineRow({
  file,
  line,
  comments,
  draftLocation,
  draftBody,
  busy,
  onOpenDraft,
  onDraftBodyChange,
  onAddComment,
  onCancelDraft,
  onRemoveComment
}: DiffFileViewProps & { line: CodexDiffLine }): ReactElement {
  const side = line.kind === "delete" ? "old" : "new";
  const lineNumber = side === "old" ? line.oldLine : line.newLine;
  const locationComments = lineNumber
    ? comments.filter((comment) => comment.side === side && comment.line === lineNumber)
    : [];
  const draftOpen = Boolean(
    lineNumber && draftLocation?.filePath === file.path &&
    draftLocation.side === side && draftLocation.line === lineNumber
  );
  return (
    <div className="codex-diff-line-wrap" role="listitem">
      <div className={`codex-diff-line ${line.kind}`}>
        <span className="codex-diff-old-line">{line.oldLine ?? ""}</span>
        <span className="codex-diff-new-line">{line.newLine ?? ""}</span>
        <button
          className="codex-diff-comment-button"
          type="button"
          title={file.truncated ? "文件改动已截断，无法添加行级批注" : "添加行级批注"}
          aria-label={`在 ${file.path} 第 ${lineNumber ?? 0} 行添加批注`}
          disabled={!lineNumber || file.truncated}
          onClick={() => {
            if (lineNumber) onOpenDraft({ filePath: file.path, side, line: lineNumber });
          }}
        >
          <MessageSquarePlus size={13} />
        </button>
        <code><span>{line.kind === "add" ? "+" : line.kind === "delete" ? "−" : " "}</span>{line.text}</code>
      </div>
      {locationComments.map((comment) => (
        <div className="codex-diff-comment" key={comment.id}>
          <span>{comment.body}</span>
          <button
            className="icon-button"
            type="button"
            title="删除批注"
            aria-label="删除代码批注"
            disabled={busy}
            onClick={() => onRemoveComment(comment.id)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      {draftOpen ? (
        <div className="codex-diff-comment-editor">
          <textarea
            rows={2}
            autoFocus
            value={draftBody}
            maxLength={4096}
            placeholder="说明这里需要怎样修改"
            aria-label={`在 ${file.path} 第 ${lineNumber ?? 0} 行添加代码批注`}
            onChange={(event) => onDraftBodyChange(event.target.value)}
          />
          <div>
            <button className="secondary" type="button" onClick={onCancelDraft}>取消</button>
            <button type="button" disabled={!draftBody.trim() || busy} onClick={onAddComment}>
              {busy ? <Loader2 className="spin" size={14} /> : <MessageSquarePlus size={14} />}
              添加批注
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function statusLabel(status: CodexDiffFile["status"]): string {
  if (status === "added") return "A";
  if (status === "deleted") return "D";
  if (status === "renamed") return "R";
  if (status === "copied") return "C";
  if (status === "type_changed") return "T";
  return "M";
}
