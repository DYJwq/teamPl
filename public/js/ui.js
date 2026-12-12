/**
 * TeamPl 前端交互增强：
 *  - 页面顶部加载进度条
 *  - Flash 提示自动淡出
 *  - 按钮点击涟漪
 *  - 代码块「复制」按钮
 *  - 顶栏滚动阴影
 *  - 滚动渐显（IntersectionObserver）
 *  - 统计数字滚动
 *  - 图表柱状条生长
 *  - 点赞 / 收藏粒子爆发
 *  - 回到顶部悬浮按钮
 * 所有效果均尊重 prefers-reduced-motion。
 */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- 页面加载进度条 ---------- */
  function initProgressBar() {
    var bar = document.createElement('div');
    bar.className = 'page-progress';
    document.body.appendChild(bar);

    requestAnimationFrame(function () {
      bar.classList.add('start');
    });

    window.addEventListener('load', function () {
      bar.classList.add('done');
      window.setTimeout(function () {
        if (bar.parentNode) bar.parentNode.removeChild(bar);
      }, 500);
    });

    // 内部跳转 / 表单提交时显示进度
    document.addEventListener('click', function (event) {
      var link = event.target.closest ? event.target.closest('a') : null;
      if (!link || !link.href || link.target === '_blank') return;
      if (link.hasAttribute('download')) return;
      if (link.getAttribute('href') && link.getAttribute('href').indexOf('#') === 0) return;
      if (link.origin !== window.location.origin) return;
      bar.classList.add('loading');
    });

    document.addEventListener('submit', function () {
      bar.classList.remove('done');
      bar.classList.add('loading');
      // 若表单校验或确认框取消了提交，则恢复进度条
      window.setTimeout(function () {
        bar.classList.remove('loading');
      }, 3000);
    });
  }

  /* ---------- Flash 提示自动淡出 ---------- */
  function initFlash() {
    var flash = document.querySelector('.flash');
    if (!flash) return;
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'flash-close';
    close.setAttribute('aria-label', '关闭提示');
    close.textContent = '×';
    close.style.cssText =
      'float:right;border:0;background:transparent;font-size:18px;line-height:1;cursor:pointer;color:inherit;opacity:.65;margin-left:12px;';
    close.addEventListener('click', function () {
      hideFlash(flash);
    });
    flash.appendChild(close);

    var timer = window.setTimeout(function () {
      hideFlash(flash);
    }, 5000);

    function hideFlash(el) {
      window.clearTimeout(timer);
      el.classList.add('flash-hide');
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 380);
    }
  }

  /* ---------- 按钮涟漪 ---------- */
  function initRipple() {
    if (reduceMotion) return;
    document.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.btn') : null;
      if (!btn) return;
      var rect = btn.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height);
      var ripple = document.createElement('span');
      ripple.className = 'ripple';
      ripple.style.width = size + 'px';
      ripple.style.height = size + 'px';
      ripple.style.left = event.clientX - rect.left - size / 2 + 'px';
      ripple.style.top = event.clientY - rect.top - size / 2 + 'px';
      btn.appendChild(ripple);
      window.setTimeout(function () {
        if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
      }, 650);
    });
  }

  /* ---------- 代码块复制按钮 ---------- */
  function initCodeCopy() {
    var blocks = document.querySelectorAll('pre.code-block');
    blocks.forEach(function (pre) {
      var code = pre.querySelector('code');
      if (!code) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.textContent = '复制';
      btn.addEventListener('click', function () {
        var text = code.textContent || '';
        var done = function () {
          btn.textContent = '已复制';
          btn.classList.add('copied');
          window.setTimeout(function () {
            btn.textContent = '复制';
            btn.classList.remove('copied');
          }, 1600);
        };
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(text).then(done, fallback);
        } else {
          fallback();
        }
        function fallback() {
          var area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          try {
            document.execCommand('copy');
            done();
          } catch (_err) {
            btn.textContent = '复制失败';
          }
          document.body.removeChild(area);
        }
      });
      pre.appendChild(btn);
    });
  }

  /* ---------- 顶栏滚动阴影 ---------- */
  function initTopbar() {
    var topbar = document.querySelector('.topbar');
    if (!topbar) return;
    var onScroll = function () {
      topbar.classList.toggle('scrolled', window.scrollY > 6);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ---------- 滚动渐显 ---------- */
  function initScrollReveal() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    var selectors = '.post-item, .stat-card, .member-card, .tag-card, .notif-item, .conv-item, tbody tr';
    var els = document.querySelectorAll(selectors);
    var hidden = [];

    els.forEach(function (el) {
      var r = el.getBoundingClientRect();
      // 首屏内元素由页面入场动画负责，不再重复渐显
      if (r.top < window.innerHeight * 0.92) return;
      hidden.push(el);
      var parent = el.parentNode;
      var same = Array.prototype.filter.call(parent.children, function (c) {
        return c.tagName === el.tagName;
      });
      var idx = same.indexOf(el);
      var delay = Math.min(idx, 8) * 55;
      el.classList.add('reveal');
      el.style.transitionDelay = delay + 'ms';
    });

    if (!hidden.length) return;

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target;
        el.classList.add('in-view');
        io.unobserve(el);
        window.setTimeout(function () {
          el.classList.remove('reveal', 'in-view');
          el.style.transitionDelay = '';
        }, 1300);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.04 });

    hidden.forEach(function (el) { io.observe(el); });
  }

  /* ---------- 图表柱状条生长 ---------- */
  function initChartBars() {
    if (reduceMotion) return;
    var cols = document.querySelectorAll('.chart-col');
    if (!cols.length) return;

    // 为每根柱子设置错峰延迟
    var charts = document.querySelectorAll('.chart');
    charts.forEach(function (chart) {
      chart.querySelectorAll('.chart-col').forEach(function (col, i) {
        var bar = col.querySelector('.chart-bar');
        if (bar) bar.style.transitionDelay = Math.min(i, 13) * 55 + 'ms';
      });
    });

    function grow(col) {
      col.classList.add('chart-pending');
      void col.offsetWidth; // 强制回流，确保从 scaleY(0) 过渡
      col.classList.add('in-view');
      window.setTimeout(function () {
        col.classList.remove('chart-pending', 'in-view');
      }, 1500);
    }

    if (!('IntersectionObserver' in window)) {
      cols.forEach(grow);
      return;
    }

    var visible = [];
    var hidden = [];
    cols.forEach(function (col) {
      if (col.getBoundingClientRect().top < window.innerHeight * 0.92) visible.push(col);
      else hidden.push(col);
    });

    visible.forEach(grow);

    if (!hidden.length) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        grow(en.target);
      });
    }, { threshold: 0.2 });
    hidden.forEach(function (col) { io.observe(col); });
  }

  /* ---------- 统计数字滚动 ---------- */
  function initCountUp() {
    if (reduceMotion) return;
    var nums = document.querySelectorAll('.stat-num');
    if (!nums.length) return;

    function run(el) {
      var raw = (el.textContent || '').replace(/[^\d-]/g, '');
      if (raw === '' || raw === '-') return;
      var target = parseInt(raw, 10);
      if (isNaN(target)) return;
      var dur = 900;
      var start = null;
      function step(ts) {
        if (start === null) start = ts;
        var p = Math.min((ts - start) / dur, 1);
        var eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
        el.textContent = Math.round(target * eased).toLocaleString('zh-CN');
        if (p < 1) requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }

    if (!('IntersectionObserver' in window)) {
      nums.forEach(function (el) { run(el); });
      return;
    }

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        run(en.target);
      });
    }, { threshold: 0.4 });

    nums.forEach(function (el) {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.95) run(el);
      else io.observe(el);
    });
  }

  /* ---------- 点赞 / 收藏粒子爆发 ---------- */
  function initBurst() {
    if (reduceMotion) return;
    var CHARS = { like: ['♥', '💙', '✨'], fav: ['★', '⭐', '✨'] };
    document.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.btn-like, .btn-fav') : null;
      if (!btn) return;
      var kind = btn.classList.contains('btn-fav') ? 'fav' : 'like';
      var colors = kind === 'fav'
        ? ['#f59e0b', '#fbbf24', '#fde68a']
        : ['#e0245e', '#f472b6', '#fb7185'];
      var rect = btn.getBoundingClientRect();
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      for (var i = 0; i < 10; i++) {
        var p = document.createElement('span');
        p.className = 'burst-particle';
        p.textContent = CHARS[kind][i % CHARS[kind].length];
        p.style.left = (cx + (Math.random() * 26 - 13)) + 'px';
        p.style.top = (cy + (Math.random() * 14 - 7)) + 'px';
        p.style.setProperty('--dx', (Math.random() * 72 - 36) + 'px');
        p.style.setProperty('--rot', (Math.random() * 60 - 30) + 'deg');
        p.style.color = colors[i % colors.length];
        p.style.fontSize = (12 + Math.random() * 9) + 'px';
        p.style.animationDelay = (Math.random() * 0.08) + 's';
        document.body.appendChild(p);
        window.setTimeout(function () {
          if (p.parentNode) p.parentNode.removeChild(p);
        }, 1000);
      }
    });
  }

  /* ---------- 回到顶部 ---------- */
  function initBackToTop() {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'back-to-top';
    btn.textContent = '↑';
    btn.setAttribute('aria-label', '回到顶部');
    document.body.appendChild(btn);

    var toggle = function () {
      btn.classList.toggle('show', window.scrollY > 420);
    };
    window.addEventListener('scroll', toggle, { passive: true });
    toggle();

    btn.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
  }

  /* ---------- 深色模式切换 ---------- */
  function initThemeToggle() {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    var current = function () {
      return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    };
    var updateIcon = function (theme) {
      btn.textContent = theme === 'dark' ? '☀️' : '🌙';
      btn.title = theme === 'dark' ? '切换到浅色模式' : '切换到深色模式';
    };
    btn.addEventListener('click', function () {
      var next = current() === 'dark' ? 'light' : 'dark';
      if (next === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
      } else {
        document.documentElement.removeAttribute('data-theme');
      }
      try { localStorage.setItem('teampl-theme', next); } catch (_e) { /* ignore */ }
      updateIcon(next);
      if (!reduceMotion) {
        btn.classList.remove('spin');
        void btn.offsetWidth;
        btn.classList.add('spin');
      }
    });
    updateIcon(current());
  }

  function init() {
    initProgressBar();
    initFlash();
    initRipple();
    initCodeCopy();
    initTopbar();
    initScrollReveal();
    initChartBars();
    initCountUp();
    initBurst();
    initBackToTop();
    initThemeToggle();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
