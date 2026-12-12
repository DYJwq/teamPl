/**
 * TeamPl 分屏 Markdown 编辑器：
 *  - 左侧编辑、右侧实时预览（预览走服务端渲染，与最终展示完全一致）；
 *  - 顶部工具栏可切换「分屏 / 编辑 / 预览」三种模式；
 *  - 同时提供发帖页的投票选项动态增删。
 * 对带 class "md-editor-src" 的 textarea 自动生效。
 */
(function () {
  'use strict';

  var PREVIEW_API = '/api/markdown/preview';

  function debounce(fn, ms) {
    var timer = null;
    return function () {
      var self = this;
      var args = arguments;
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        fn.apply(self, args);
      }, ms);
    };
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /** 初始化一个分屏编辑器。 */
  function initEditor(textarea) {
    if (textarea.dataset.mdEditor === '1') return;
    textarea.dataset.mdEditor = '1';

    var wrapper = document.createElement('div');
    wrapper.className = 'md-editor md-mode-split';

    // 工具栏
    var bar = document.createElement('div');
    bar.className = 'md-editor-bar';
    var modes = [
      { key: 'split', label: '分屏' },
      { key: 'edit', label: '编辑' },
      { key: 'preview', label: '预览' },
    ];
    modes.forEach(function (m) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-sm md-editor-mode';
      btn.dataset.mode = m.key;
      btn.textContent = m.label;
      btn.addEventListener('click', function () {
        setMode(m.key);
      });
      bar.appendChild(btn);
    });

    // 编辑面板
    var editPane = document.createElement('div');
    editPane.className = 'md-editor-pane';

    // 预览面板
    var previewPane = document.createElement('div');
    previewPane.className = 'md-editor-pane md-editor-preview';
    var previewBody = document.createElement('div');
    previewBody.className = 'markdown-body';
    previewPane.appendChild(previewBody);

    // 先把 wrapper 插入 textarea 原来的位置，再移动 textarea，
    // 避免 textarea 先被移入未挂载节点后无法复原。
    var host = textarea.parentNode;
    host.insertBefore(wrapper, textarea);
    wrapper.appendChild(bar);
    wrapper.appendChild(editPane);
    wrapper.appendChild(previewPane);
    editPane.appendChild(textarea);

    var modeButtons = bar.querySelectorAll('.md-editor-mode');
    function setMode(mode) {
      wrapper.classList.toggle('md-mode-split', mode === 'split');
      wrapper.classList.toggle('md-mode-edit', mode === 'edit');
      wrapper.classList.toggle('md-mode-preview', mode === 'preview');
      modeButtons.forEach(function (b) {
        b.classList.toggle('btn-primary', b.dataset.mode === mode);
        b.classList.toggle('btn-ghost', b.dataset.mode !== mode);
      });
      if (mode === 'preview') render();
      if (mode === 'edit') textarea.focus();
    }

    var renderSeq = 0;
    function render() {
      var seq = ++renderSeq;
      var content = textarea.value || '';
      if (!String(content).trim()) {
        previewBody.innerHTML = '<p class="muted">还没有内容，输入后自动预览…</p>';
        return;
      }
      previewBody.innerHTML = '<p class="muted">渲染中…</p>';
      fetch(PREVIEW_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content }),
      })
        .then(function (res) {
          return res.json();
        })
        .then(function (data) {
          if (seq !== renderSeq) return;
          if (data && data.success) {
            previewBody.innerHTML = data.data.html;
          } else {
            previewBody.innerHTML = '<p class="muted">' + escapeHtml((data && data.message) || '预览失败') + '</p>';
          }
        })
        .catch(function () {
          if (seq !== renderSeq) return;
          previewBody.innerHTML = '<p class="muted">预览请求失败，请稍后重试。</p>';
        });
    }
    var renderDebounced = debounce(render, 400);

    textarea.addEventListener('input', renderDebounced);
    render();
  }

  /** 投票选项编辑器：动态增删选项行。 */
  function initPollEditor() {
    var boxes = document.querySelectorAll('.poll-options-editor');
    boxes.forEach(function (box) {
      if (box.dataset.pollEditor === '1') return;
      box.dataset.pollEditor = '1';
      var addBtn = box.parentNode.querySelector('[data-poll-add]');
      var removeBtns = function () {
        box.querySelectorAll('[data-poll-remove]').forEach(function (b) {
          if (b.dataset.pollRemove === '1') return;
          b.dataset.pollRemove = '1';
          b.addEventListener('click', function () {
            var rows = box.querySelectorAll('.poll-option-row');
            if (rows.length <= 2) return; // 至少保留 2 个
            b.parentNode.parentNode.removeChild(b.parentNode);
          });
        });
      };
      removeBtns();
      if (addBtn) {
        addBtn.addEventListener('click', function () {
          var rows = box.querySelectorAll('.poll-option-row');
          if (rows.length >= 20) return;
          var row = document.createElement('div');
          row.className = 'poll-option-row';
          var input = document.createElement('input');
          input.name = 'poll_options';
          input.maxLength = 60;
          input.placeholder = '选项 ' + (rows.length + 1);
          var hidden = document.createElement('input');
          hidden.type = 'hidden';
          hidden.name = 'poll_option_ids';
          hidden.value = '';
          var del = document.createElement('button');
          del.type = 'button';
          del.className = 'btn btn-ghost btn-sm poll-remove';
          del.textContent = '移除';
          row.appendChild(input);
          row.appendChild(hidden);
          row.appendChild(del);
          box.appendChild(row);
          removeBtns();
        });
      }
    });
  }

  function initAll() {
    document.querySelectorAll('textarea.md-editor-src').forEach(initEditor);
    initPollEditor();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }
})();
