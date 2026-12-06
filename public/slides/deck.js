/* 作品簡報：章節進場、鍵盤翻章、獎狀產生器 */
(function () {
  'use strict';

  var chapters = Array.prototype.slice.call(document.querySelectorAll('.chapter'));
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- 章節進場（標題 → 文字 → 圖，錯開 70ms）----
  chapters.forEach(function (section) {
    section.classList.add('enter');
    if (!('IntersectionObserver' in window)) {
      section.classList.add('in');
      return;
    }
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -12% 0px', threshold: 0.08 }
    );
    io.observe(section);
  });

  // ---- 鍵盤：上下鍵／PageUp・Down／Home・End ----
  function currentIndex() {
    var y = window.scrollY + window.innerHeight * 0.35;
    var idx = 0;
    chapters.forEach(function (section, i) {
      if (section.offsetTop <= y) idx = i;
    });
    return idx;
  }

  function goTo(index) {
    var target = chapters[Math.max(0, Math.min(chapters.length - 1, index))];
    if (!target) return;
    window.scrollTo({ top: target.offsetTop, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  document.addEventListener('keydown', function (event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    var tag = (event.target && event.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === ' ') {
      event.preventDefault();
      goTo(currentIndex() + 1);
    } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
      event.preventDefault();
      goTo(currentIndex() - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      goTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      goTo(chapters.length - 1);
    }
  });

  // ---- 遊玩連結 ----
  // 預覽頁是嵌在平台框裡的（麥克風會被擋），所以「玩遊戲」一律指到沙箱的獨立網址。
  // 沙箱每次重新部署會換網址：部署後把下面這行換成新的 sandbox URL 就好。
  var PLAY_URL = 'https://haquaso-app.vito1317.com/sandbox/fQKYhcO2URI9L54vIdAhA9eu6vtPFQ1lOuFiZTJK/game.html';
  (function fixPlayLinks() {
    var root = window.location.pathname.replace(/\/?(?:public\/)?slides\/(?:index\.html)?$/, '/');
    var game = PLAY_URL || root + 'game.html';
    Array.prototype.forEach.call(document.querySelectorAll('[data-play]'), function (a) {
      a.setAttribute('href', game);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noreferrer');
    });
  })();

  // ---- 獎狀產生器 ----
  var canvas = document.getElementById('cert-canvas');
  var form = document.getElementById('cert-form');
  var input = document.getElementById('cert-name');
  var download = document.getElementById('cert-download');
  var W = 360;
  var H = 256;
  var PREFIX = '見證人　結印法師 ';
  var NAME_X = 44;
  var NAME_Y = 208;

  function drawCertificate(name) {
    var g = canvas.getContext('2d');
    if (!g) return;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, canvas.width, canvas.height);
    var img = canvas.baseImage;
    if (img) g.drawImage(img, 0, 0, canvas.width, canvas.height);

    var scale = canvas.width / W;
    g.font = '12px "Cubic 11", "Noto Sans TC", sans-serif';
    g.textBaseline = 'top';
    g.fillStyle = '#6b4a24';
    var prefixWidth = g.measureText(PREFIX).width;
    g.save();
    g.scale(scale, scale);
    g.font = '12px "Cubic 11", "Noto Sans TC", sans-serif';
    g.textBaseline = 'top';
    g.fillStyle = '#6b4a24';
    g.fillText(name, NAME_X + prefixWidth + 1, NAME_Y);
    g.restore();
  }

  // 先把空白獎狀載進來（載不到就只畫名字，仍然可用）
  var base = new Image();
  base.onload = function () {
    canvas.baseImage = base;
    drawCertificate(input && input.value.trim() ? input.value.trim().slice(0, 14) : '');
  };
  base.onerror = function () {
    drawCertificate('');
  };
  base.src = './img/certificate-blank.png';

  if (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var name = (input && input.value.trim()) || '';
      drawCertificate(name.slice(0, 14));
      if (input) input.blur();
    });
  }

  if (download) {
    download.addEventListener('click', function () {
      var name = (input && input.value.trim()) || '';
      drawCertificate(name.slice(0, 14));
      var out = document.createElement('canvas');
      out.width = canvas.width * 2;
      out.height = canvas.height * 2;
      var og = out.getContext('2d');
      og.imageSmoothingEnabled = false;
      og.drawImage(canvas, 0, 0, out.width, out.height);
      var url = out.toDataURL('image/png');
      var a = document.createElement('a');
      a.href = url;
      a.download = '勇氣獎_' + (name || '結印法師') + '.png';
      a.click();
    });
  }
})();
