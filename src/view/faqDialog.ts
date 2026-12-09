// Frequently asked questions, opened from the home screen.

import './startDialog.css';
import { h } from './dom';

export function openFaqDialog() {
  const title = h('strong', {}, 'FAQ');
  const body = h('div', { class: 'modal-body' });
  const foot = h('div', { class: 'modal-foot' });
  const form = h('form', { class: 'modal-inner', method: 'dialog' }, h('div', { class: 'modal-head' }, title), body, foot);
  const dlg = h('dialog', { class: 'modal start' }, form);
  const button = (label: string, cls: string, onClick?: () => void) => h('button', { type: 'button', class: `btn ${cls}`, onClick }, label);

  /** Frequently asked questions, each one opened by clicking it. */
  function showFaq() {
    title.textContent = 'FAQ';
    const qa = (q: string, open: boolean, ...a: (HTMLElement | string)[]) =>
      h('details', { class: 'faq-item', open }, h('summary', {}, q), h('div', { class: 'faq-answer' }, ...a));
    body.replaceChildren(
      qa(
        'Is my data sent anywhere?',
        false,
        h('p', {}, 'No. Everything stays on your computer. The tool makes no network requests: no upload, no account, no tracking, no fonts or scripts from other servers.'),
        h('p', {}, 'The one exception is AI coding, and only if you use it: you set up an AI service yourself (its address and your key), and the tool shows what will be sent and where before you send it. With an AI server on your own computer, even that stays local.'),
        h('p', {}, 'Your documents, codes and memos are saved in this browser’s storage, on this computer and in this browser only. To keep a backup, move to another computer or share your work, use “Export project” (or “Download all projects” on the home screen): it downloads a file that you keep or pass on yourself.'),
        h('p', { class: 'muted' }, 'Clearing the browser’s data for this site (or a private window being closed) deletes what is stored there, so export regularly.'),
      ),
      qa(
        'It runs in my browser — how can it be offline?',
        false,
        h('p', {}, 'The browser is only the program that runs the tool, like a PDF viewer shows a PDF. The whole tool is one web page with everything inside it. Once the page is loaded, all the work happens on your computer; nothing is fetched or sent afterwards.'),
        h('p', {}, 'If you open the tool from a web address, only the tool itself is downloaded, once, like any web page; your documents are never part of that. You can also save the page (one .html file) and open it from your computer without any internet connection.'),
      ),
      qa(
        'What is the basic workflow?',
        false,
        h(
          'ol',
          {},
          h('li', {}, 'Create a project on the home screen and add your transcripts as .txt files, or PNG/JPEG pictures (“Add” › “Add files”, or drop them on the document list). Folders help to organize them.'),
          h('li', {}, 'Open a document and highlight a passage. Type a code (existing codes are suggested) and press Enter. “Parent > Child” creates a subcode; “memo: …” adds a memo.'),
          h('li', {}, 'Refine the codebook: rename, describe, nest, merge and order codes; drag pins to adjust coded passages.'),
          h('li', {}, 'Export the project regularly (“Export project”) as a backup and to share it.'),
          h('li', {}, 'To compare: each coder exports their project; import the others under “Compare ▾”. Their coding appears next to yours; review and challenge it, and consolidate an agreed coding.'),
          h('li', {}, 'Export results as CSV tables or as a REFI-QDA project for other QDA programs.'),
        ),
      ),
      qa(
        'Can several people code the same project?',
        false,
        h('p', {}, 'Yes, in two ways: everyone codes their own copy and you compare and consolidate them (Compare ▾), or the project file is passed on and each person codes under their own name (Coder ▾ in the top bar). Every code remembers who made it.'),
      ),
    );
    foot.replaceChildren(h('span', { class: 'grow' }), button('Close', 'primary', () => dlg.close()));
  }

  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  showFaq();
}
