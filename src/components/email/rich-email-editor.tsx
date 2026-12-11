"use client";

import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyleKit } from "@tiptap/extension-text-style";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Palette,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const COLORS = ["#111827", "#6b7280", "#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#0284c7", "#1e3a5f", "#7c3aed"];

/** Plain text (signature, forwarded message) as editor paragraphs. */
export function textToEditorHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => `<p>${esc(block).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function ToolButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40",
        active && "bg-primary/10 text-primary",
      )}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const t = useTranslations("Email.editor");
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      strike: e.isActive("strike"),
      heading: e.isActive("heading", { level: 2 }),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      link: e.isActive("link"),
      left: e.isActive({ textAlign: "left" }),
      center: e.isActive({ textAlign: "center" }),
      right: e.isActive({ textAlign: "right" }),
      table: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });

  const setLink = () => {
    const current = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt(t("linkPrompt"), current ?? "https://");
    if (url === null) return;
    const v = url.trim();
    if (!v || v === "https://") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const href = /^(https?:|mailto:|tel:)/i.test(v) ? v : `https://${v}`;
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  };

  const c = () => editor.chain().focus();
  const sep = <span className="mx-0.5 h-5 w-px bg-border" />;

  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1">
      <ToolButton label={t("bold")} active={s.bold} onClick={() => c().toggleBold().run()}><Bold className="size-4" /></ToolButton>
      <ToolButton label={t("italic")} active={s.italic} onClick={() => c().toggleItalic().run()}><Italic className="size-4" /></ToolButton>
      <ToolButton label={t("underline")} active={s.underline} onClick={() => c().toggleUnderline().run()}><Underline className="size-4" /></ToolButton>
      <ToolButton label={t("strike")} active={s.strike} onClick={() => c().toggleStrike().run()}><Strikethrough className="size-4" /></ToolButton>
      <DropdownMenu>
        <DropdownMenuTrigger
          title={t("color")}
          aria-label={t("color")}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Palette className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto p-2">
          <div className="grid grid-cols-5 gap-1.5">
            {COLORS.map((col) => (
              <button
                key={col}
                type="button"
                aria-label={col}
                onClick={() => c().setColor(col).run()}
                className="size-6 rounded-full border border-border"
                style={{ backgroundColor: col }}
              />
            ))}
            <button
              type="button"
              onClick={() => c().unsetColor().run()}
              className="col-span-5 mt-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
            >
              {t("noColor")}
            </button>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {sep}
      <ToolButton label={t("heading")} active={s.heading} onClick={() => c().toggleHeading({ level: 2 }).run()}><Heading2 className="size-4" /></ToolButton>
      <ToolButton label={t("bulletList")} active={s.bullet} onClick={() => c().toggleBulletList().run()}><List className="size-4" /></ToolButton>
      <ToolButton label={t("numberedList")} active={s.ordered} onClick={() => c().toggleOrderedList().run()}><ListOrdered className="size-4" /></ToolButton>
      <ToolButton label={t("quote")} active={s.quote} onClick={() => c().toggleBlockquote().run()}><Quote className="size-4" /></ToolButton>
      <ToolButton label={t("link")} active={s.link} onClick={setLink}><Link2 className="size-4" /></ToolButton>
      {sep}
      <ToolButton label={t("alignLeft")} active={s.left} onClick={() => c().setTextAlign("left").run()}><AlignLeft className="size-4" /></ToolButton>
      <ToolButton label={t("alignCenter")} active={s.center} onClick={() => c().setTextAlign("center").run()}><AlignCenter className="size-4" /></ToolButton>
      <ToolButton label={t("alignRight")} active={s.right} onClick={() => c().setTextAlign("right").run()}><AlignRight className="size-4" /></ToolButton>
      {sep}
      <DropdownMenu>
        <DropdownMenuTrigger
          title={t("table")}
          aria-label={t("table")}
          className={cn(
            "flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground",
            s.table && "bg-primary/10 text-primary",
          )}
        >
          <Table2 className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-52">
          <DropdownMenuItem onClick={() => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
            {t("insertTable")}
          </DropdownMenuItem>
          {s.table && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => c().addRowAfter().run()}>{t("addRow")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => c().addColumnAfter().run()}>{t("addColumn")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => c().deleteRow().run()}>{t("deleteRow")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => c().deleteColumn().run()}>{t("deleteColumn")}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => c().toggleHeaderRow().run()}>{t("headerRow")}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={() => c().deleteTable().run()}>
                {t("deleteTable")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolButton label={t("divider")} onClick={() => c().setHorizontalRule().run()}><Minus className="size-4" /></ToolButton>
      <ToolButton label={t("clear")} onClick={() => c().unsetAllMarks().clearNodes().run()}><RemoveFormatting className="size-4" /></ToolButton>
      <span className="ml-auto flex">
        <ToolButton label={t("undo")} disabled={!s.canUndo} onClick={() => c().undo().run()}><Undo2 className="size-4" /></ToolButton>
        <ToolButton label={t("redo")} disabled={!s.canRedo} onClick={() => c().redo().run()}><Redo2 className="size-4" /></ToolButton>
      </span>
    </div>
  );
}

/**
 * The email message box with a formatting toolbar: bold, italic,
 * underline, colours, headings, lists, links, alignment and tables.
 * Gives back the HTML (cleaned again on the server) and the plain text.
 */
export function RichEmailEditor({
  value,
  onChange,
  placeholder,
  minHeight = 260,
  disabled = false,
  id,
}: {
  /** HTML. A new value from outside (a draft that loaded) replaces the content. */
  value: string;
  onChange: (html: string, text: string) => void;
  placeholder?: string;
  minHeight?: number;
  disabled?: boolean;
  id?: string;
}) {
  const last = useRef(value);
  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        codeBlock: false,
        code: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
      }),
      TextStyleKit.configure({ backgroundColor: false, fontFamily: false, fontSize: false, lineHeight: false }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
    ],
    content: value,
    editorProps: { attributes: { ...(id ? { id } : {}), class: "outline-none", role: "textbox", "aria-multiline": "true" } },
    onUpdate: ({ editor: e }) => {
      const html = e.isEmpty ? "" : e.getHTML();
      last.current = html;
      onChange(html, e.getText({ blockSeparator: "\n\n" }));
    },
  });

  // A draft or signature that arrived after the editor opened.
  useEffect(() => {
    if (!editor || value === last.current) return;
    last.current = value;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  return (
    <div className="overflow-hidden rounded-lg border border-input bg-background focus-within:border-ring">
      {editor && <Toolbar editor={editor} />}
      <div className="relative">
        {editor?.isEmpty && placeholder && (
          <p className="pointer-events-none absolute left-3 top-2.5 text-sm text-muted-foreground">{placeholder}</p>
        )}
        <EditorContent
          editor={editor}
          className={cn(
            "max-h-[60vh] overflow-y-auto px-3 py-2.5 text-sm text-foreground",
            "[&_.ProseMirror]:outline-none [&_p]:my-1.5 [&_h1]:mb-2 [&_h1]:mt-3 [&_h1]:text-xl [&_h1]:font-semibold",
            "[&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold",
            "[&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-6",
            "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
            "[&_a]:text-primary [&_a]:underline [&_hr]:my-3 [&_hr]:border-border",
            "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:table-fixed",
            "[&_td]:border [&_td]:border-border [&_td]:p-1.5 [&_td]:align-top [&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:p-1.5 [&_th]:text-left [&_th]:font-semibold",
            "[&_td_p]:my-0 [&_th_p]:my-0 [&_.selectedCell]:bg-primary/10",
          )}
          style={{ minHeight }}
        />
      </div>
    </div>
  );
}
