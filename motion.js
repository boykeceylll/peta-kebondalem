/* Umpan balik tombol dan panel. Tanpa animasi hiasan; mati bila pengguna
 * memilih "kurangi gerakan" (prefers-reduced-motion). */
(function () {
  'use strict';
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var can = !!Element.prototype.animate;

  function on() { return can && !mq.matches; }

  function play(el, frames, ms) {
    if (!on() || !el) return null;
    return el.animate(frames, { duration: ms, easing: 'ease-out', fill: 'backwards' });
  }

  /* Ukuran tombol/kotak berubah mulus saat status atau isinya diganti. */
  function morph(el, change) {
    var a = el && !el.hidden ? el.getBoundingClientRect() : null;
    change();
    if (!a) return;
    var b = el.getBoundingClientRect();
    if (a.width !== b.width || a.height !== b.height) {
      play(el, [
        { width: a.width + 'px', height: a.height + 'px', overflow: 'hidden' },
        { width: b.width + 'px', height: b.height + 'px', overflow: 'hidden' },
      ], 200);
    }
  }

  /* Dialog dan panel bawah: geser masuk saat dibuka, geser keluar saat ditutup. */
  var proto = window.HTMLDialogElement && HTMLDialogElement.prototype;
  if (proto && proto.showModal && can) {
    var show = proto.showModal;
    var close = proto.close;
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
      play(this, [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }], 200);
    };
    proto.close = function (value) {
      var d = this;
      if (d._pkExit) return;
      if (!d.open || !on()) { close.call(d, value); return; }
      d._pkExit = d.animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px)' }],
        { duration: 170, easing: 'ease-in', fill: 'forwards' }
      );
      var done = function () { finish(d, value); };
      d._pkExit.onfinish = done;
      setTimeout(done, 250);
    };
    document.addEventListener('cancel', function (e) {
      if (e.target.tagName === 'DIALOG' && e.cancelable) { e.preventDefault(); e.target.close(); }
    }, true);
  }

  window.PKMotion = { morph: morph };
})();
