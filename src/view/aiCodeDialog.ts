// The AI coding dialog. Setup: the codes to apply, the documents, how the text is split
// (paragraphs, or whole documents where the model quotes passages) and whether coded examples
// are shared. Then the requests run (with progress, cancellable) and each suggestion is reviewed:
// it fits or it does not. Only accepted suggestions are coded, as one undo step.

import './aiCode.css';
import './document/pins.css';
import { applyAccepted, runAiJob } from '../controller/aiCoding';
import { ANSWER_FORMATS, ANSWER_FORMATS_NEW_CODES, DEFAULT_PROMPTS, aiBatches, textSize, type AiJob, type AiPrompts, type AiSplit, type AiSuggestion } from '../model/aiCoding';
import { aiConfigured, aiHost, loadAiSettings, type AiSettings } from '../model/aiSettings';
import type { ParagraphBreak } from '../model/autoCode';
import { codeById, codeChain, codePath, codesInTreeOrder, subtreeOf } from '../model/codes';
import { getDoc } from '../model/documents';
import { lineLabel, lineOf, lineStartsOf } from '../model/lines';
import type { Doc } from '../model/types';
import { project } from '../model/state';
import { openAiSettings } from './aiSettingsDialog';
import { docPicker } from './docPicker';
import { h, hexToRgba } from './dom';
import { confirmAction, notify } from './feedback';
import { cycleWithChildren } from './multiSelect';
import { currentDocument } from './windows';

/** Asking before a job with this many requests (each costs time and, with paid APIs, money). */
const MANY_REQUESTS = 40;

export async function openAiCodeDialog() {
  let settings = loadAiSettings();
  if (!aiConfigured(settings)) {
    const set = await openAiSettings();
    if (!set || !aiConfigured(set)) return;
    settings = set;
  }
  if (!project.codes.length) return notify('Create the codes first: AI coding applies codes from your codebook.', 'No codes yet');
  if (!project.docs.length) return notify('Add documents first.', 'No documents');

  const dlg = h('dialog', { class: 'modal ai-code' });
  const body = h('div', { class: 'modal-body ai-body' });
  const foot = h('div', { class: 'modal-foot' });
  const title = h('strong', { class: 'grow' }, 'AI coding');
  let controller: AbortController | null = null;
  let suggestions: AiSuggestion[] = [];
  let closeOk = false;

  // Local prompt state, initialized from settings (but not stored back in settings anymore)
  let prompts: AiPrompts = { ...DEFAULT_PROMPTS };

  const close = () => {
    closeOk = true;
    dlg.close();
  };
  dlg.addEventListener('close', () => {
    controller?.abort();
    dlg.remove();
  });
  // Esc or Close: suggestions not applied yet are lost, so ask first.
  const requestClose = async () => {
    const pending = suggestions.some((s) => s.status !== 'rejected');
    if (!pending || closeOk) return close();
    const ok = await confirmAction('Suggestions you have not applied are lost.', {
      title: 'Close AI coding?',
      confirm: 'Close and discard',
      cancel: 'Keep reviewing',
      danger: true,
    });
    if (ok) close();
  };
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    void requestClose();
  });

  dlg.append(
    h(
      'div',
      { class: 'modal-inner' },
      h(
        'div',
        { class: 'modal-head' },
        title,
        h('button', { type: 'button', class: 'btn small', title: 'API, key and model', onClick: () => void editSettings() }, 'AI settings'),
      ),
      body,
      foot,
    ),
  );
  currentDocument().body.append(dlg);
  dlg.showModal();

  const editSettings = async () => {
    // Just open the settings dialog; the current prompts are used for the next job
    const set = await openAiSettings();
    if (set) {
      settings = set;
    }
    setup.refresh();
  };

  // ---------------- setup ----------------
  const setup = setupPanel(() => settings, prompts, (job) => void run(job), requestClose);
  const showSetup = () => {
    title.textContent = 'AI coding';
    body.replaceChildren(setup.el);
    foot.replaceChildren(...setup.foot);
    setup.refresh();
  };

  // ---------------- running and review ----------------
  const run = async (job: AiJob) => {
    const total = aiBatches(job).length;
    if (total > MANY_REQUESTS) {
      const ok = await confirmAction(`This sends ${total} requests to ${aiHost(settings)}. With a paid API, each request costs money.`, {
        title: `Send ${total} requests?`,
        confirm: `Send ${total} requests`,
      });
      if (!ok) return;
    }
    suggestions = [];
    const review = reviewPanel(() => suggestions, job);
    title.textContent = 'AI coding: review the suggestions';
    body.replaceChildren(review.el);
    controller = new AbortController();
    const cancelBtn = h('button', { type: 'button', class: 'btn', onClick: () => controller?.abort() }, 'Stop requests');
    const applyBtn = h('button', { type: 'button', class: 'btn primary', onClick: () => applyAccepted(suggestions) && close() }, 'Apply');
    const backBtn = h('button', {
      type: 'button',
      class: 'btn',
      title: 'Change the codes, documents or options and send again',
      onClick: async () => {
        const pending = suggestions.some((s) => s.status !== 'rejected');
        if (pending && !(await confirmAction('Suggestions you have not applied are lost.', { title: 'Start over?', confirm: 'Discard and start over', cancel: 'Keep reviewing', danger: true }))) return;
        suggestions = [];
        showSetup();
      },
    }, 'Start over');
    const updateApply = () => {
      const n = suggestions.filter((s) => s.status === 'accepted').length;
      applyBtn.disabled = !n;
      applyBtn.textContent = n ? `Code ${n} accepted passage${n === 1 ? '' : 's'}` : 'Code accepted passages';
    };
    review.onStatusChange(updateApply);
    foot.replaceChildren(backBtn, cancelBtn, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'btn', onClick: () => void requestClose() }, 'Close'), applyBtn);
    updateApply();
    review.progress(0, total);
    try {
      await runAiJob(settings, job, controller.signal, (p) => {
        suggestions.push(...p.suggestions);
        review.add(p.suggestions, p.problems);
        review.progress(p.done, p.total);
      });
      review.finished(controller.signal.aborted ? 'Stopped. The suggestions so far can be reviewed.' : '');
    } catch (e) {
      review.finished((e as Error).message, true);
    }
    controller = null;
    cancelBtn.remove();
    updateApply();
  };

  showSetup();
}

// ======================= setup panel =======================

function setupPanel(settings: () => AiSettings, prompts: AiPrompts, onRun: (job: AiJob) => void, onClose: () => void) {
  // ---- prompt field helper ----
  const promptField = (key: keyof AiPrompts, rows: number, placeholder: string): HTMLTextAreaElement => {
    const area = h('textarea', { class: 'field ai-prompt-text', rows, spellcheck: 'false', placeholder });
    area.value = prompts[key];
    return area;
  };

  // Reset button helper
  const resetPromptButton = (field: HTMLTextAreaElement, key: keyof AiPrompts) => {
    const btn = h('button', { type: 'button', class: 'btn small', title: 'Reset to default' }, 'Reset');
    btn.addEventListener('click', () => {
      field.value = DEFAULT_PROMPTS[key];
    });
    return btn;
  };

  // Auto-save on input - update local prompts state
  const setupAutoSave = (field: HTMLTextAreaElement, key: keyof AiPrompts) => {
    field.addEventListener('input', () => {
      prompts[key] = field.value;
    });
  };

  // ---- prompts section helpers ----
  const fixedFormat = (text: string) =>
    h('p', { class: 'ai-format' }, h('span', { class: 'muted' }, 'Always added (the tool reads the answer in this form): '), h('br'), h('code', {}, text));

  // Paragraph prompt - appears with paragraph options (defined here so it can be included in paragraphOptions)
  const paragraphTask = promptField('paragraphTask', 4, DEFAULT_PROMPTS.paragraphTask);
  setupAutoSave(paragraphTask, 'paragraphTask');
  const paragraphTaskReset = resetPromptButton(paragraphTask, 'paragraphTask');
  const paragraphPromptSection = h(
    'div',
    { class: 'ai-prompt' },
    h('label', { class: 'label' }, 'Prompt'),
    paragraphTask,
    fixedFormat(ANSWER_FORMATS.paragraph),
    h('span', { class: 'muted ai-prompt-reset' }, ' ', paragraphTaskReset),
  );

  // ---- codes ----
  const chosenCodes = new Set<string>();
  const filter = h('input', { type: 'search', class: 'field', placeholder: 'Filter codes' });
  const codeList = h('div', { class: 'ai-codes' });
  const codeCount = h('span', { class: 'muted' });
  let renderCodes = () => {
    const q = filter.value.trim().toLowerCase();
    codeList.replaceChildren(
      ...codesInTreeOrder()
        .filter((c) => !q || codePath(c).toLowerCase().includes(q))
        .map((c) => {
          const box = h('input', { type: 'checkbox', checked: chosenCodes.has(c.id) });
          // A parent code: itself, then with its subcodes, then none (see cycleWithChildren).
          box.addEventListener('change', () => {
            cycleWithChildren(chosenCodes, c.id, subtreeOf(c.id).filter((x) => x.id !== c.id).map((x) => x.id));
            renderCodes();
            update();
          });
          return h(
            'label',
            { class: 'ai-code-row', style: { paddingLeft: `${(codeChain(c).length - 1) * 16 + 4}px` }, title: c.description || 'No definition: the AI only sees the name.' },
            box,
            h('span', { class: 'swatch', style: { background: c.color } }),
            h('span', { class: 'ai-code-name' }, c.name),
            c.description?.trim() ? null : h('span', { class: 'ai-tag' }, 'no definition'),
          );
        }),
    );
  };
  filter.addEventListener('input', renderCodes);
  const setAllCodes = (on: boolean) => {
    const q = filter.value.trim().toLowerCase();
    for (const c of codesInTreeOrder()) if (!q || codePath(c).toLowerCase().includes(q)) on ? chosenCodes.add(c.id) : chosenCodes.delete(c.id);
    renderCodes();
    update();
  };

  // ---- documents ----
  const docs = docPicker(() => update());

  // ---- splitting ----
  const name = `ai-split-${Math.random().toString(36).slice(2)}`;
  const radio = (group: string, value: string, checked = false) => h('input', { type: 'radio', name: group, value, checked });
  const byParagraph = radio(name, 'paragraph', true);
  const byDocument = radio(name, 'document');
  const breakLine = radio(`${name}-b`, 'line');
  const breakBlank = radio(`${name}-b`, 'blank', true);
  const breakCustom = radio(`${name}-b`, 'custom');
  const separators = h('textarea', { class: 'field', rows: 2, placeholder: 'One separator per line, e.g.\nInterviewer:' });
  const batchParagraphs = h('input', { type: 'checkbox' });

  // ---- examples ----
  const shareExamples = h('input', { type: 'checkbox' });
  const perCode = h('select', { class: 'field' }, ...[1, 2, 3, 5, 10].map((n) => h('option', { value: String(n), selected: n === 3 }, String(n))));
  const exampleNote = h('span', { class: 'muted' });

  // ---- new codes ----
  const allowNewCodes = h('input', { type: 'checkbox' });
  const newCodesPrompt = h('div', { class: 'ai-prompt', hidden: true },
    h('label', { class: 'label' }, 'Prompt (when allowing new codes)'),
    h('p', { class: 'ai-format' }, h('span', { class: 'muted' }, 'The answer format when new codes are allowed: '), h('br'), h('code', {}, ANSWER_FORMATS_NEW_CODES.paragraph)),
  );
  const updateNewCodesPrompt = () => {
    // Show/hide the prompt section based on allowNewCodes checkbox
    newCodesPrompt.hidden = !allowNewCodes.checked;
    // When visible, show the correct format based on split mode
    const format = byDocument.checked ? ANSWER_FORMATS_NEW_CODES.document : ANSWER_FORMATS_NEW_CODES.paragraph;
    // The code element should be the last child
    newCodesPrompt.lastElementChild!.textContent = format;
  };

  // ---- summary and sending ----
  const summary = h('div', { class: 'ai-summary' });
  const sendBtn = h('button', { type: 'button', class: 'btn primary' }, 'Send');

  const split = (): AiSplit =>
    byDocument.checked
      ? { mode: 'document' }
      : {
          mode: 'paragraph',
          paragraphBreak: (breakLine.checked ? 'line' : breakCustom.checked ? 'custom' : 'blank') as ParagraphBreak,
          separators: separators.value.split('\n').map((s) => s.trim()).filter(Boolean),
          batchParagraphs: batchParagraphs.checked,
        };

  // Paragraph options
  const paragraphOptions = h(
    'div',
    { class: 'ac-paragraph-options' },
    h('span', {}, 'How do you want to divide documents into paragraphs?'),
    h('label', {}, breakLine, ' every line break defines a new paragraph'),
    h('label', {}, breakBlank, ' empty lines define a new paragraph'),
    h('label', {}, breakCustom, ' custom separators (a new paragraph starts where one occurs):'),
    separators,
  );

  // Coding prompt - appears at the top
  const codingPrompt = promptField('system', 4, DEFAULT_PROMPTS.system);
  setupAutoSave(codingPrompt, 'system');
  const codingPromptReset = resetPromptButton(codingPrompt, 'system');
  const codingPromptSection = h(
    'div',
    { class: 'ai-prompt' },
    h('label', { class: 'label ai-section' }, 'Coding instructions for the LLM (sent as system message)'),
    codingPrompt,
    h('span', { class: 'muted ai-prompt-reset' }, ' ', codingPromptReset),
  );

  // Document prompt - appears with document options
  const documentTask = promptField('documentTask', 4, DEFAULT_PROMPTS.documentTask);
  setupAutoSave(documentTask, 'documentTask');
  const documentTaskReset = resetPromptButton(documentTask, 'documentTask');
  const documentPromptSection = h(
    'div',
    { class: 'ai-prompt' },
    h('label', { class: 'label' }, 'Prompt'),
    documentTask,
    fixedFormat(ANSWER_FORMATS.document),
    h('span', { class: 'muted ai-prompt-reset' }, ' ', documentTaskReset),
  );

  // ---- codebook and examples preview ----
  const previewPrompt = h('div', { class: 'ai-preview-prompt' });
  const docById = (id: string) => project.docs.find((d) => d.id === id);

  // Build the prompt text that would be sent (user message content)
  const buildPreviewPromptText = (j: AiJob): string => {
    const codes = j.codeIds.map((id) => codeById(id)!);
    // Build codebook text similar to codebookText() in aiCoding.ts
    const codebookLines: string[] = [];
    codes.forEach((code, idx) => {
      const codeRef = `C${idx + 1}`;
      const path = codePath(code);
      const lines = [`${codeRef}: ${path}`];
      if (code.description?.trim()) {
        lines.push(`  Definition: ${code.description.trim().replace(/\s+/g, ' ')}`);
      }
      if (shareExamples.checked && j.examplesPerCode > 0) {
        const segs = project.segments.filter((seg) => seg.codeId === code.id);
        segs.slice(0, j.examplesPerCode).forEach((seg, exIdx) => {
          const doc = docById(seg.docId);
          const text = seg.text.length > 200 ? `${seg.text.slice(0, 200)}…` : seg.text;
          lines.push(`  Example ${exIdx + 1}: "${text}" (from ${doc?.name || 'unknown doc'})`);
        });
      }
      codebookLines.push(lines.join('\n'));
    });
    const codebook = `Codebook:\n${codebookLines.join('\n')}`;

    // Add task
    const task = j.prompts.paragraphTask || DEFAULT_PROMPTS.paragraphTask;

    // Add answer format
    const answerFormat = j.allowNewCodes
      ? (j.split.mode === 'paragraph' ? ANSWER_FORMATS_NEW_CODES.paragraph : ANSWER_FORMATS_NEW_CODES.document)
      : (j.split.mode === 'paragraph' ? ANSWER_FORMATS.paragraph : ANSWER_FORMATS.document);

    if (j.split.mode === 'paragraph') {
      // Generate paragraphs and show them grouped by batches (respecting batchChars)
      const { separators, paragraphBreak } = j.split;
      const batchChars = j.batchChars;
      const paragraphsForDoc = (doc: Doc) => {
        // Use same paragraph logic as autoCode.ts
        const cuts: [number, number][] = [];
        if (paragraphBreak === 'line') {
          for (const m of doc.content.matchAll(/\n/g)) cuts.push([m.index!, m.index! + 1]);
        } else if (paragraphBreak === 'blank') {
          for (const m of doc.content.matchAll(/\n[ \t]*\n\s*/g)) cuts.push([m.index!, m.index! + m[0].length]);
        } else {
          for (const sep of (separators ?? []).filter(Boolean)) {
            for (const m of doc.content.matchAll(new RegExp(escapeRegex(sep), 'g'))) cuts.push([m.index!, m.index!]);
          }
        }
        cuts.sort((a, b) => a[0] - b[0]);
        const out: [number, number][] = [];
        let from = 0;
        for (const [end, next] of [...cuts, [doc.content.length, doc.content.length] as [number, number]]) {
          let a = from;
          let b = end;
          while (a < b && /\s/.test(doc.content[a])) a++;
          while (b > a && /\s/.test(doc.content[b - 1])) b--;
          if (b > a) out.push([a, b]);
          from = Math.max(from, next);
        }
        return out;
      };

      // Build units (paragraphs) for all documents
      type Unit = { docId: string; start: number; end: number; content: string; docIdx: number };
      const units: Unit[] = [];
      j.docIds.forEach((docId, i) => {
        const doc = docById(docId);
        if (!doc) return;
        const paras = paragraphsForDoc(doc);
        paras.forEach(([start, end]) => {
          units.push({ docId, start, end, content: doc.content.slice(start, end), docIdx: i });
        });
      });

      // Group units into batches based on batchChars (simulating aiBatches)
      const batches: Unit[][] = [];
      // If batchParagraphs is false (one paragraph per request), each unit is its own batch
      if (!j.split.batchParagraphs) {
        batches.push(...units.map((u) => [u]));
      } else {
        let current: Unit[] = [];
        let size = 0;
        for (const u of units) {
          const len = u.end - u.start;
          if (current.length && size + len > batchChars) {
            batches.push(current);
            current = [];
            size = 0;
          }
          current.push(u);
          size += len;
        }
        if (current.length) batches.push(current);
      }

      // Show first batch as preview (up to 3 paragraphs from the batch)
      // If no batches, show empty state
      if (batches.length === 0) {
        return `${codebook}\n\n${task}\n${answerFormat}\n\nPassages:\n[No paragraphs found]`;
      }

      // Show the first batch (what would be sent in the first request)
      const firstBatch = batches[0];
      const parts = firstBatch.map((u, i) => `[P${i + 1}]\n${u.content}`);
      const previewText = parts.join('\n\n');

      // Add note about batching if there are more batches
      let note = '';
      // When batchParagraphs is false, each paragraph is sent separately
      if (!j.split.batchParagraphs) {
        note = `\n\nNote: Each paragraph is sent in a separate request for more detailed analysis.`;
      } else if (batches.length > 1) {
        note = `\n\nNote: This is one of ${batches.length} requests. Each request sends a group of paragraphs up to ${batchChars} characters.`;
      } else if (firstBatch.length > 3) {
        // If first batch has many paragraphs, show an ellipsis note
        note = `\n\nNote: This batch contains ${firstBatch.length} paragraphs. Paragraphs are grouped to stay within ${batchChars} characters per request.`;
      }

      return `${codebook}\n\n${task}\n${answerFormat}\n\nPassages:\n${previewText}${note}`;
    } else {
      // Document mode - show actual document content
      const doc = docById(j.docIds[0]);
      if (!doc) return `${codebook}\n\n${task}\n${answerFormat}\n\nText:\n[Document not found]`;
      return `${codebook}\n\n${task}\n${answerFormat}\n\nText:\n${doc.content}`;
    }
  };

  // Escape regex special characters
  const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const updatePreview = () => {
    const j = job();
    if (!j.codeIds.length || !j.docIds.length) {
      previewPrompt.replaceChildren();
      previewPrompt.textContent = 'Choose codes and documents to see the preview.';
      return;
    }

    // Show the full prompt text that would be sent
    const promptText = buildPreviewPromptText(j);
    previewPrompt.replaceChildren(
      h('pre', { class: 'ai-preview-text' }, promptText),
    );
  };

  // Update preview when relevant fields change
  const updatePreviewOn = (el: EventTarget | null) => {
    if (el) {
      el.removeEventListener('change', updatePreview);
      el.addEventListener('change', updatePreview);
    }
  };
  updatePreviewOn(filter);
  updatePreviewOn(shareExamples);
  updatePreviewOn(perCode);
  // Update when code checkboxes change
  const originalRenderCodes = renderCodes;
  renderCodes = () => {
    originalRenderCodes();
    updatePreview();
  };

  const job = (): AiJob => {
    return {
      codeIds: codesInTreeOrder().filter((c) => chosenCodes.has(c.id)).map((c) => c.id),
      docIds: [...docs.chosen],
      split: split(),
      examplesPerCode: shareExamples.checked ? Number(perCode.value) : 0,
      batchChars: settings().batchChars,
      prompts: {
        system: codingPrompt.value.trim() || DEFAULT_PROMPTS.system,
        paragraphTask: paragraphTask.value.trim() || DEFAULT_PROMPTS.paragraphTask,
        documentTask: documentTask.value.trim() || DEFAULT_PROMPTS.documentTask,
      },
      allowNewCodes: allowNewCodes.checked,
    };
  };

  const update = () => {
    const s = settings();
    const j = job();
    codeCount.textContent = `${j.codeIds.length} chosen`;
    const isParagraphMode = j.split.mode === 'paragraph';
    paragraphOptions.hidden = !isParagraphMode;
    separators.disabled = !breakCustom.checked;
    paragraphPromptSection.hidden = !isParagraphMode;
    documentPromptSection.hidden = isParagraphMode;
    newCodesPrompt.hidden = !allowNewCodes.checked;
    updateNewCodesPrompt();
    updatePreview();

    const withExamples = j.codeIds.filter((id) => project.segments.some((seg) => seg.codeId === id)).length;
    exampleNote.textContent = j.codeIds.length ? `${withExamples} of ${j.codeIds.length} chosen codes have coded passages to share.` : '';
    perCode.disabled = !shareExamples.checked;

    const why = !j.codeIds.length
      ? 'Choose at least one code.'
      : !j.docIds.length
        ? 'Choose at least one document.'
        : j.split.mode === 'paragraph' && j.split.paragraphBreak === 'custom' && !j.split.separators.length
          ? 'Enter at least one separator (or choose another way paragraphs end).'
          : '';
    sendBtn.textContent = `Send to ${aiHost(s)}`;
    if (why) {
      summary.replaceChildren(h('p', { class: 'muted' }, why));
      sendBtn.disabled = true;
      return;
    }
    const batches = aiBatches(j);
    const units = batches.flat().length;
    const chars = textSize(batches);
    sendBtn.disabled = !batches.length;
    summary.replaceChildren(
      h(
        'p',
        {},
        j.split.mode === 'paragraph'
          ? `${units} paragraph${units === 1 ? '' : 's'} in ${batches.length} request${batches.length === 1 ? '' : 's'}`
          : `${j.docIds.length} document${j.docIds.length === 1 ? '' : 's'} in ${batches.length} request${batches.length === 1 ? '' : 's'}`,
        ` · about ${chars.toLocaleString()} characters of text · model ${s.model}`,
      ),
      h(
        'p',
        { class: 'ai-privacy' },
        `The text of the chosen documents${j.examplesPerCode ? ', the shared examples' : ''} and the chosen codes with their definitions are sent to `,
        h('strong', {}, aiHost(s)),
        '. Make sure this is allowed for your data (participants\' consent, ethics approval, data protection).',
      ),
    );
  };
  for (const el of [byParagraph, byDocument, breakLine, breakBlank, breakCustom, shareExamples, perCode, allowNewCodes, batchParagraphs]) el.addEventListener('change', update);
  separators.addEventListener('input', update);
  sendBtn.addEventListener('click', () => onRun(job()));
  // Update when prompts change
  [codingPrompt, paragraphTask, documentTask].forEach((field) => field.addEventListener('input', update));

  renderCodes();
  const el = h(
    'div',
    { class: 'ai-setup' },
    codingPromptSection,
    h('label', { class: 'label ai-section' }, h('span', { class: 'grow' }, 'Codes to apply '), codeCount),
    h(
      'div',
      { class: 'row' },
      filter,
      h('button', { type: 'button', class: 'btn small', onClick: () => setAllCodes(true) }, 'All'),
      h('button', { type: 'button', class: 'btn small', onClick: () => setAllCodes(false) }, 'None'),
    ),
    codeList,
    h('p', { class: 'muted ai-note' }, 'The AI decides by each code\'s name and definition (code details → Description). Codes without a definition are guessed from the name.'),
    h('label', { class: 'label ai-section ac-docs-label' }, h('span', { class: 'grow' }, 'Documents to apply codes to'), h('label', { class: 'ac-all' }, docs.allBox, ' All documents')),
    docs.list,
    h('label', { class: 'label ai-section' }, 'Document processing'),
    h(
      'div',
      { class: 'ai-choices' },
      h('label', {}, byParagraph, h('span', {}, h('strong', {}, 'Paragraph by paragraph'), ' — paragraphs are sent grouped together or one at a time.')),
      paragraphOptions,
      h('label', { class: 'ai-check' }, batchParagraphs, ' Batch paragraphs together (up to 6000 chars per request - sends fewer requests)'),
      h('label', { class: 'ai-check' }, h('span', { class: 'muted' }, '(uncheck to send one paragraph per request - more detailed analysis)')),
      h('label', {}, byDocument, h('span', {}, h('strong', {}, 'Whole documents'), ' — entire documents are sent (long documents in pieces).')),
    ),
    paragraphPromptSection,
    documentPromptSection,
    h('label', { class: 'label ai-section' }, 'Share code examples?'),
    h('label', { class: 'ai-check' }, shareExamples, ' Share passages you already coded with the chosen codes as examples, up to ', perCode, ' per code'),
    exampleNote,
    h('label', { class: 'label ai-section' }, 'Allow new codes?'),
    h('label', { class: 'ai-check' }, allowNewCodes, ' Let the AI suggest new codes that are not in the codebook'),
    h('p', { class: 'muted ai-note' }, 'When enabled, the AI can suggest new codes. You can edit the code name and description after accepting a new code suggestion.'),
    newCodesPrompt,
    h('label', { class: 'label ai-section' }, 'Prompt preview (this will be sent to the LLM)'),
    h('div', { class: 'ai-preview-section' }, previewPrompt),
    h('label', { class: 'label ai-section' }, 'Summary'),
    summary,
  );
  const foot = [h('span', { class: 'grow' }), h('button', { type: 'button', class: 'btn', onClick: onClose }, 'Close'), sendBtn];

  const refresh = () => {
    update();
    // Update prompt fields with current local prompt state
    codingPrompt.value = prompts.system;
    paragraphTask.value = prompts.paragraphTask;
    documentTask.value = prompts.documentTask;
  };

  return { el, foot, refresh };
}

// ======================= review panel =======================

/**
 * A suggestion's passage within its context, shown as in the document: with line numbers, the
 * passage highlighted in the code's color, and a pin at each end that moves that end by dragging
 * (as when coding in the document). Clicking shows the whole context, or less of it again.
 * `onChange` is called when a pin is let go at a new position.
 */
function passageView(doc: Doc, s: AiSuggestion, color: string, onChange: () => void): HTMLElement {
  const [from, to] = s.context;
  const starts = lineStartsOf(doc);
  const passage = () => ({ start: s.start + (s.editStart ?? 0), end: s.end + (s.editEnd ?? 0) });
  const text = h('div', { class: 'ai-lines' });
  const startPin = h('div', { class: 'text-pin start', title: 'Drag to move the start of the passage' }, h('span', { class: 'text-pin-knob' }));
  const endPin = h('div', { class: 'text-pin end', title: 'Drag to move the end of the passage' }, h('span', { class: 'text-pin-knob' }));
  const layer = h('div', { class: 'pin-layer' }, startPin, endPin);
  const box = h('div', { class: 'ai-sugg-text', title: 'Click to show the whole paragraph or less · drag the pins to change the passage' }, text, layer);
  box.style.borderLeftColor = color;
  box.style.setProperty('--pin-color', color);

  // The part of the context shown: all of it, or (shortened) some words around the passage.
  let full = false;
  let shown: [number, number] = [from, to];
  const near = 160;
  const setShown = () => {
    const { start, end } = passage();
    if (full) return void (shown = [from, to]);
    let a = Math.max(from, start - near);
    if (a > from) a = Math.min(start, a + (doc.content.slice(a, start).search(/\s/) + 1 || 0));
    let b = Math.min(to, end + near);
    if (b < to) {
      const cut = doc.content.slice(end, b).search(/\s\S*$/);
      if (cut >= 0) b = end + cut;
    }
    shown = [a, b];
  };

  /** A piece of text that knows where it is in the document (for finding the offset under the pointer). */
  const piece = (start: number, end: number, cls?: string, bg?: string) => {
    const el = h(cls === 'mark' ? 'mark' : 'span', { class: cls === 'mark' ? 'ai-coded' : 'ai-context', 'data-start': String(start) }, doc.content.slice(start, end));
    if (bg) el.style.background = bg;
    return el;
  };
  const render = () => {
    const { start, end } = passage();
    const [a, b] = shown;
    const first = lineOf(starts, a);
    const last = lineOf(starts, Math.max(a, b - 1));
    const rows: HTMLElement[] = [];
    for (let i = first; i <= last; i++) {
      const ls = Math.max(a, starts[i]);
      const le = Math.min(b, i + 1 < starts.length ? starts[i + 1] - 1 : doc.content.length);
      const lt = h('span', { class: 'ai-lt', 'data-end': String(le) });
      if (i === first && a > from) lt.append(h('span', { class: 'ai-ellipsis' }, '…'));
      const ms = Math.max(ls, Math.min(start, le));
      const me = Math.max(ms, Math.min(end, le));
      if (ms > ls) lt.append(piece(ls, ms));
      if (me > ms) lt.append(piece(ms, me, 'mark', hexToRgba(color, 0.32)));
      if (le > me) lt.append(piece(me, le));
      if (i === last && b < to) lt.append(h('span', { class: 'ai-ellipsis' }, '…'));
      rows.push(h('div', { class: 'ai-line' }, h('span', { class: 'ai-ln', 'data-n': String(i + 1) }), lt));
    }
    text.replaceChildren(...rows);
    place();
  };

  /** The pins at the start of the passage's first line and the end of its last, as in the document. */
  const place = () => {
    const rects = [...text.querySelectorAll('mark.ai-coded')].flatMap((m) => [...m.getClientRects()]).filter((r) => r.width || r.height);
    layer.hidden = !rects.length;
    if (!rects.length) return;
    const origin = box.getBoundingClientRect();
    const firstR = rects[0];
    const lastR = rects[rects.length - 1];
    Object.assign(startPin.style, { left: `${firstR.left - origin.left}px`, top: `${firstR.top - origin.top}px`, height: `${firstR.height}px` });
    Object.assign(endPin.style, { left: `${lastR.right - origin.left}px`, top: `${lastR.top - origin.top}px`, height: `${lastR.height}px` });
  };
  new ResizeObserver(place).observe(box);

  /** The document offset under a point, or null if it is not over the shown text. */
  const offsetAt = (x: number, y: number): number | null => {
    const d = box.ownerDocument as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    let node: Node | undefined;
    let offset = 0;
    if (d.caretPositionFromPoint) {
      const p = d.caretPositionFromPoint(x, y);
      if (p) [node, offset] = [p.offsetNode, p.offset];
    } else if (d.caretRangeFromPoint) {
      const r = d.caretRangeFromPoint(x, y);
      if (r) [node, offset] = [r.startContainer, r.startOffset];
    }
    if (!node || !text.contains(node)) return null;
    const el = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node) as HTMLElement | null;
    if (node.nodeType === Node.TEXT_NODE && el?.dataset.start) return Number(el.dataset.start) + offset;
    // Past the end of a line (or on the ellipsis): the line's end.
    const lt = el?.closest<HTMLElement>('.ai-lt') ?? el?.querySelector<HTMLElement>('.ai-lt');
    if (!lt) return null;
    const before = [...lt.childNodes].slice(0, offset).reverse().find((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.start);
    return before ? Number(before.dataset.start) + (before.textContent ?? '').length : offset === 0 ? Number(lt.querySelector<HTMLElement>('[data-start]')?.dataset.start ?? lt.dataset.end) : Number(lt.dataset.end);
  };

  // Dragging a pin moves that end of the passage character by character, within the shown text.
  let dragged = false;
  const drag = (which: 'start' | 'end') => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const before = passage();
    const win = box.ownerDocument.defaultView ?? window;
    const body = box.ownerDocument.body;
    layer.classList.add('dragging');
    body.classList.add('pin-dragging');
    const move = (ev: PointerEvent) => {
      const at = offsetAt(ev.clientX, ev.clientY);
      if (at === null) return;
      const { start, end } = passage();
      // A passage keeps at least one character; the pins cannot pass each other.
      if (which === 'start') s.editStart = Math.max(shown[0], Math.min(at, end - 1)) - s.start;
      else s.editEnd = Math.min(shown[1], Math.max(at, start + 1)) - s.end;
      render();
    };
    const up = () => {
      win.removeEventListener('pointermove', move);
      win.removeEventListener('pointerup', up);
      layer.classList.remove('dragging');
      body.classList.remove('pin-dragging');
      // The click after letting go does not open or close the context.
      dragged = true;
      win.setTimeout(() => (dragged = false), 0);
      const now = passage();
      if (now.start !== before.start || now.end !== before.end) onChange();
    };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  };
  startPin.addEventListener('pointerdown', drag('start'));
  endPin.addEventListener('pointerdown', drag('end'));

  box.addEventListener('click', (e) => {
    // Not while selecting text, and not on the pins.
    if (dragged || (e.target as Element).closest('.text-pin') || box.ownerDocument.getSelection()?.toString()) return;
    full = !full;
    box.classList.toggle('expanded', full);
    setShown();
    render();
  });

  setShown();
  render();
  return box;
}

function reviewPanel(all: () => AiSuggestion[], job: AiJob) {
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach((f) => f());

  const progressBar = h('progress', { class: 'ai-progress', max: 1, value: 0 });
  const progressText = h('span', { class: 'muted' });
  const counts = h('span', { class: 'ai-counts' });
  const codeFilterOptions = [h('option', { value: '' }, 'All codes'), ...job.codeIds.map((id) => h('option', { value: id }, codePath(codeById(id)!)))];
  if (job.allowNewCodes) codeFilterOptions.push(h('option', { value: '_new' }, 'New codes'));
  const codeFilter = h('select', { class: 'field' }, ...codeFilterOptions);
  const statusFilter = h(
    'select',
    { class: 'field' },
    h('option', { value: '' }, 'All suggestions'),
    h('option', { value: 'open' }, 'Not decided'),
    h('option', { value: 'accepted' }, 'Fits'),
    h('option', { value: 'rejected' }, 'Does not fit'),
  );
  const list = h('div', { class: 'ai-list' });
  const problemList = h('ul', {});
  const problems = h('details', { class: 'ai-problems', hidden: true }, h('summary', {}), problemList);
  const message = h('p', { class: 'ai-message', hidden: true });

  const shown = () =>
    all().filter((s) => (!codeFilter.value || s.codeId === codeFilter.value || (codeFilter.value === '_new' && s.newCode)) && (!statusFilter.value || s.status === statusFilter.value));
  const renderCounts = () => {
    const s = all();
    const n = (st: AiSuggestion['status']) => s.filter((x) => x.status === st).length;
    const newCodes = s.filter((x) => x.newCode).length;
    let text = `${s.length} suggestion${s.length === 1 ? '' : 's'} · ${n('accepted')} fit · ${n('rejected')} do not fit · ${n('open')} not decided`;
    if (newCodes > 0) text += ` · ${newCodes} new code${newCodes === 1 ? '' : 's'}`;
    counts.textContent = text;
  };
  const setStatus = (items: AiSuggestion[], status: AiSuggestion['status']) => {
    for (const s of items) s.status = status;
    render();
    changed();
  };

  const card = (s: AiSuggestion): HTMLElement => {
    const doc = getDoc(s.docId);
    if (!doc) return h('div', {});
    // For new codes, we create a temporary code object with the suggested name
    const newCode = s.newCode;
    const code = newCode ? { id: s.codeId, name: newCode.name, color: '#6b7280', parentId: undefined, order: 0 } : codeById(s.codeId);
    if (!code) return h('div', {});
    const el = h('div', { class: `ai-sugg ${s.status} ${newCode ? 'new-code' : ''}` });
    const toggle = (st: AiSuggestion['status']) => () => {
      s.status = s.status === st ? 'open' : st;
      el.replaceWith(card(s));
      renderCounts();
      changed();
    };
    // Where the passage is (updated when it is changed with the pins).
    const where = h('span', { class: 'muted ai-sugg-where' });
    const edited = () => !!(s.editStart || s.editEnd);
    const showWhere = () => {
      where.textContent = `${doc.name} ${lineLabel(doc, s.start + (s.editStart ?? 0), s.end + (s.editEnd ?? 0))}${edited() ? ' · changed' : ''}`;
      where.title = edited() ? 'You changed the passage the AI suggested' : '';
    };
    showWhere();
    const quote = passageView(doc, s, code.color, showWhere);

    el.append(
      h(
        'div',
        { class: 'ai-sugg-head' },
        h('span', { class: 'swatch', style: { background: code.color } }),
        h('strong', { class: 'ai-sugg-code', title: newCode ? 'New code suggested by AI' : codePath(code) }, newCode ? `New code: ${newCode.name}` : codePath(code)),
        s.alreadyCoded ? h('span', { class: 'ai-tag', title: 'Your coding already has this code here' }, 'already coded') : null,
        newCode ? h('span', { class: 'ai-tag', title: 'This code is not in your codebook yet' }, 'new code') : null,
        h('span', { class: 'grow' }),
        where,
      ),
      quote,
      ...(s.reason ? [h('p', { class: 'ai-sugg-reason' }, s.reason)] : []),
      ...(newCode && newCode.description ? [h('p', { class: 'ai-sugg-reason' }, newCode.description)] : []),
      h(
        'div',
        { class: 'ai-sugg-actions' },
        h('button', { type: 'button', class: `btn small fits${s.status === 'accepted' ? ' on' : ''}`, 'aria-pressed': String(s.status === 'accepted'), onClick: toggle('accepted') }, ' Fits'),
        h('button', { type: 'button', class: `btn small misfit${s.status === 'rejected' ? ' on' : ''}`, 'aria-pressed': String(s.status === 'rejected'), onClick: toggle('rejected') }, ' Does not fit'),
      ),
    );
    return el;
  };

  const render = () => {
    renderCounts();
    const items = shown();
    list.replaceChildren(...(items.length ? items.map(card) : [h('p', { class: 'muted' }, all().length ? 'No suggestions match the filter.' : 'No suggestions yet.')]));
  };
  codeFilter.addEventListener('change', render);
  statusFilter.addEventListener('change', render);

  const el = h(
    'div',
    { class: 'ai-review' },
    h('div', { class: 'ai-progress-row' }, progressBar, progressText),
    message,
    h(
      'div',
      { class: 'ai-toolbar' },
      counts,
      h('span', { class: 'grow' }),
      codeFilter,
      statusFilter,
      h('button', { type: 'button', class: 'btn small', title: 'Mark all shown suggestions that are not decided as fitting', onClick: () => setStatus(shown().filter((s) => s.status === 'open'), 'accepted') }, 'All shown fit'),
      h('button', { type: 'button', class: 'btn small', title: 'Mark all shown suggestions that are not decided as not fitting', onClick: () => setStatus(shown().filter((s) => s.status === 'open'), 'rejected') }, 'None of the shown fit'),
    ),
    problems,
    list,
  );
  render();

  return {
    el,
    onStatusChange: (f: () => void) => listeners.push(f),
    progress(done: number, total: number) {
      progressBar.max = Math.max(1, total);
      progressBar.value = done;
      progressText.textContent = done < total ? `Request ${done + 1} of ${total}...` : `${total} request${total === 1 ? '' : 's'} done`;
    },
    add(items: AiSuggestion[], issues: string[]) {
      if (issues.length) {
        problemList.append(...issues.map((p) => h('li', {}, p)));
        problems.hidden = false;
        const n = problemList.children.length;
        problems.querySelector('summary')!.textContent = `${n} problem${n === 1 ? '' : 's'} (e.g. quotes not found, failed requests)`;
      }
      if (items.length) render();
      else renderCounts();
      changed();
    },
    finished(text: string, error = false) {
      // Keep progress bar visible - set to completed state
      progressBar.value = progressBar.max;
      if (!all().length && !text) text = 'The AI found no passages that the chosen codes fit.';
      if (text) {
        message.textContent = text;
        message.className = `ai-message${error ? ' error' : ''}`;
        message.hidden = false;
      }
      progressText.textContent = 'Complete';
      render();
    },
  };
}
