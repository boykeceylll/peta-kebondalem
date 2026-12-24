/* Lapisan motion Peta Kebondalem. Hanya tampilan: tidak menyentuh data, peta, atau routing. */
(function () {
  'use strict';
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var can = !!Element.prototype.animate;
  var spring = 'cubic-bezier(.22,1,.36,1)';
  if (window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)')) {
    spring = 'linear(0,.12,.38,.65,.85,.97,1.03,1.04,1.025,1.01,1)';
  }
  function on() { return can && !mq.matches; }
  function play(el, frames, opt) {
    if (!on() || !el) return null;
    var o = { duration: 340, easing: spring, fill: 'backwards' };
    for (var k in opt) o[k] = opt[k];
    return el.animate(frames, o);
  }
  function rect(el) { return el.getBoundingClientRect(); }
  function seen(r) { return r.width > 0 && r.bottom > 0 && r.top < innerHeight; }
  function enter(el, i) {
    play(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { delay: Math.min(i, 8) * 40 });
  }
  /* salinan sementara untuk animasi keluar / perpindahan konteks */
  function ghost(el, r, to, ms) {
    if (!on() || !seen(r)) return;
    var g = el.cloneNode(true);
    g.removeAttribute('id');
    g.setAttribute('aria-hidden', 'true');
    g.setAttribute('inert', '');
    g.classList.add('pk-ghost');
    g.style.cssText += ';left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
    document.body.appendChild(g);
    var a = g.animate([{ opacity: 1, transform: 'none' }, to], { duration: ms || 180, easing: 'ease-in', fill: 'forwards' });
    a.onfinish = a.oncancel = function () { g.remove(); };
  }
  function flip(el, from) {
    var to = rect(el), x = from.left - to.left, y = from.top - to.top;
    if (x || y) play(el, [{ transform: 'translate(' + x + 'px,' + y + 'px)' }, { transform: 'none' }]);
  }
  /* daftar: layout (FLIP), stagger, dan exit */
  function key(el) { var h = el.querySelector('.item-head'); return h ? h.textContent : el.textContent; }
  function listBefore() {
    return Array.prototype.map.call(document.querySelectorAll('#list > .item'), function (el) {
      return { key: key(el), el: el, r: rect(el) };
    });
  }
  function listAfter(old) {
    var map = {}, fresh = 0, gone = 0;
    old.forEach(function (o) { map[o.key] = o; });
    Array.prototype.forEach.call(document.querySelectorAll('#list > .item'), function (el) {
      var k = key(el), o = map[k];
      if (o && seen(o.r)) flip(el, o.r);
      else if (seen(rect(el))) enter(el, fresh++);
      delete map[k];
    });
    Object.keys(map).forEach(function (k) {
      if (seen(map[k].r) && gone++ < 6) ghost(map[k].el, map[k].r, { opacity: 0, transform: 'scale(.96)' });
    });
  }
  /* kategori: indikator aktif berpindah (shared element) dan fokus dipertahankan */
  function chipsBefore() {
    var box = document.getElementById('chips'), a = box.querySelectorAll('.chip.active');
    var f = Array.prototype.indexOf.call(box.children, document.activeElement);
    return { r: a.length === 1 ? rect(a[0]) : null, focus: f, scroll: box.scrollLeft, first: !box.children.length };
  }
  function chipsAfter(p) {
    var box = document.getElementById('chips'), a = box.querySelectorAll('.chip.active');
    box.scrollLeft = p.scroll;
    Array.prototype.forEach.call(box.children, function (c, i) {
      c.setAttribute('aria-pressed', String(c.classList.contains('active')));
      if (p.first) enter(c, i);
    });
    if (p.focus > -1 && box.children[p.focus]) box.children[p.focus].focus({ preventScroll: true });
    if (p.r && a.length === 1) {
      var n = rect(a[0]);
      play(a[0], [{ transformOrigin: '0 0', transform: 'translate(' + (p.r.left - n.left) + 'px,' + (p.r.top - n.top) + 'px) scale(' +
        p.r.width / n.width + ',' + p.r.height / n.height + ')' }, { transformOrigin: '0 0', transform: 'none' }]);
    }
  }
  /* rolling numbers: teks akhir sama persis, jadi pembaca layar tidak dibanjiri angka antara */
  var last = {};
  function roll(el, id) {
    var text = el.textContent, nums = text.match(/\d+(?:[.,]\d+)?/g) || [], prev = last[id] || [];
    last[id] = nums;
    if (!on()) return;
    el.textContent = '';
    text.split(/(\d+(?:[.,]\d+)?)/).forEach(function (part, i) {
      if (!(i % 2)) { el.appendChild(document.createTextNode(part)); return; }
      var s = document.createElement('span'), n = (i - 1) / 2;
      s.className = 'pk-num';
      s.textContent = part;
      el.appendChild(s);
      if (prev[n] !== part) {
        var dir = parseFloat(part) < parseFloat(prev[n]) ? -1 : 1;
        play(s, [{ opacity: 0, transform: 'translateY(' + dir * 80 + '%)' }, { opacity: 1, transform: 'none' }], { delay: n * 40 });
      }
    });
  }
  /* morph: lebar/tinggi berubah mulus saat isi atau state diganti */
  function morph(el, change) {
    var a = el && !el.hidden ? rect(el) : null;
    change();
    if (!el) return;
    var b = rect(el);
    if (!a) enter(el, 0);
    else if (a.width !== b.width || a.height !== b.height) {
      play(el, [{ width: a.width + 'px', height: a.height + 'px', overflow: 'hidden' },
        { width: b.width + 'px', height: b.height + 'px', overflow: 'hidden' }], { duration: 300 });
    }
  }
  function leave(el) { if (el && !el.hidden) ghost(el, rect(el), { opacity: 0, transform: 'translateY(8px)' }); }
  /* shared element: nama fasilitas terbang dari kartu ke peta */
  function toMap(source) {
    var card = source && source.closest && source.closest('.item');
    var head = card && card.querySelector('.item-head'), map = document.getElementById('map');
    if (!head || !map) return;
    var r = rect(head), m = rect(map);
    ghost(head, r, { opacity: 0, transform: 'translate(' + (m.left + m.width / 2 - r.left - r.width / 2) + 'px,' +
      (m.top + m.height / 2 - r.top - r.height / 2) + 'px) scale(.6)' }, 420);
  }
  /* modal & bottom sheet: tumbuh dari tombol pemicu, keluar sebelum ditutup */
  var proto = window.HTMLDialogElement && HTMLDialogElement.prototype;
  var origin = null;
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (b) origin = rect(b);
  }, true);
  if (proto && proto.showModal && can) {
    var show = proto.showModal, close = proto.close;
    var finish = function (d, value) {
      var a = d._pkExit;
      if (!a) return;
      d._pkExit = null;
      close.call(d, value);
      a.cancel();
    };
    proto.showModal = function () {
      finish(this);
      if (this.open) return;
      show.call(this);
      var r = rect(this), x = 0;
      if (origin) x = Math.max(-40, Math.min(40, (origin.left + origin.width / 2 - r.left - r.width / 2) / 4));
      play(this, [{ opacity: 0, transform: 'translate(' + x + 'px,32px) scale(.96)' }, { opacity: 1, transform: 'none' }]);
      Array.prototype.forEach.call(this.querySelectorAll('.more-actions > *, .emergency-grid > *, #cameraList > *'), enter);
    };
    proto.close = function (value) {
      var d = this;
      if (d._pkExit) return;
      if (!d.open || !on()) { close.call(d, value); return; }
      d._pkExit = d.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px) scale(.98)' }],
        { duration: 170, easing: 'ease-in', fill: 'forwards' });
      var done = function () { finish(d, value); };
      d._pkExit.onfinish = done;
      setTimeout(done, 250);
    };
    document.addEventListener('cancel', function (e) {
      if (e.target.tagName === 'DIALOG' && e.cancelable) { e.preventDefault(); e.target.close(); }
    }, true);
  }
  window.PKMotion = { listBefore: listBefore, listAfter: listAfter, chipsBefore: chipsBefore, chipsAfter: chipsAfter,
    roll: roll, morph: morph, leave: leave, toMap: toMap };
})();
