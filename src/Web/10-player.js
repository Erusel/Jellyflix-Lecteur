/* ============================================================
   JELLYFLIX PLAYER - refonte du lecteur
   - Passer l'intro / résumé / générique (segments Jellyfin ou chapitres)
   - Carte « Épisode suivant »
   - Écran de pause façon Netflix (titre + synopsis)
   - Double-clic gauche/droite : -10 s / +10 s
   - Vitesse, format d'image, luminosité/contraste/saturation
   - Taille des sous-titres, minuteur de sommeil
   - Capture d'écran, Picture-in-Picture, statistiques
   - Raccourcis clavier étendus
   Plugin Jellyflix Lecteur. Jellyfin 10.11 à 12.3 (mode Legacy), client web.
   (le style des barres natives est dans le thème Jellyflix, pages/player.css)
   - Les boutons Jellyflix sont intégrés à la barre de contrôle native (un seul overlay)
   - Un seul bouton « Passer l'intro » : le bouton natif / Intro Skipper est masqué
   ============================================================ */
(function () {
  "use strict";

  /* ---------- Utilitaires ---------- */
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  function api() { return window.ApiClient; }
  function vid() { return document.querySelector("video.htmlvideoplayer") || document.querySelector("video"); }
  function inPlayer() { return /^#\/video/.test(location.hash); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ":" + pad(m) : m) + ":" + pad(x);
  }
  function esc(t) { var d = document.createElement("div"); d.textContent = t == null ? "" : t; return d.innerHTML; }
  function speedTxt(x) { return String(x).replace(".", ",") + "\u00d7"; }

  /* ---------- État ---------- */
  var S = {
    speed: 1,
    fit: "auto",
    bright: parseFloat(LS.get("nf_bright", "1")),
    contrast: parseFloat(LS.get("nf_contrast", "1")),
    sat: parseFloat(LS.get("nf_sat", "1")),
    sub: parseFloat(LS.get("nf_sub", "1")),
    autoskip: LS.get("nf_autoskip", "0") === "1",
    autonext: LS.get("nf_autonext", "1") === "1",
    stats: false,
    sleepAt: 0,
    sleepEnd: false,
    sleepFading: false
  };
  var cur = { id: null, item: null, segs: [], next: null };
  var root, panel, idleT, pauseT, toastT, tickN = 0;
  var introState = { pending: false, hold: false, last: 0 };

  /* ---------- Styles ---------- */
  var css = `
  #nfp { display: none; position: fixed; inset: 0; z-index: 9000; pointer-events: none;
    font-family: "Inter", "Helvetica Neue", Arial, sans-serif; color: #fff; }
  body.nf-video #nfp { display: block; }

  .nfp-bar { position: absolute; top: 14px; right: 18px; display: flex; gap: .5rem; opacity: 0; transform: translateY(-6px);
    transition: opacity .25s, transform .25s; pointer-events: none; }
  #nfp.show .nfp-bar { opacity: 1; transform: none; pointer-events: auto; }
  #nfp:not(.osd-mode) .nfp-bar { top: 84px; }   /* repli si la barre native est introuvable : sous l'en-tête */

  /* Boutons Jellyflix intégrés dans la barre de contrôle native (un seul overlay) */
  .nfp-bar.in-osd { position: static; display: inline-flex; align-items: center; gap: .15rem; margin: 0 .3rem;
    opacity: 1; transform: none; pointer-events: auto; }
  .nfp-bar.in-osd .nfp-btn { min-width: 40px; height: 40px; padding: 0 .45rem; border: 0; background: transparent; }
  .nfp-bar.in-osd .nfp-btn:hover { background: rgba(255,255,255,.12); transform: scale(1.12); }
  .nfp-bar.in-osd .nfp-btn.on { background: transparent; color: var(--nf-red, #e50914); }
  .nfp-bar.in-osd .nfp-btn .material-icons { font-size: 1.55rem; }
  #nfp.osd-mode #nfp-panel { top: auto; bottom: 165px; max-height: calc(100vh - 230px); }
  #nfp-panel { width: min(330px, calc(100vw - 24px)); }

  /* Écrans tactiles : moins de boutons dans la barre (le reste est dans le panneau ⚙), éléments au-dessus des contrôles */
  @media (hover: none) and (pointer: coarse) {
    .nfp-bar.in-osd #nfp-b-shot, .nfp-bar.in-osd #nfp-b-pip, .nfp-bar.in-osd #nfp-b-speed { display: none !important; }
    .nfp-bar.in-osd .nfp-btn { min-width: 44px; height: 44px; }
    #nfp-panel { right: 12px; }
    #nfp.osd-mode #nfp-panel { bottom: calc(150px + env(safe-area-inset-bottom, 0px)); max-height: calc(100vh - 170px); }
    .nfp-keys, #nfp-panel h4.nfp-keys-h { display: none; }
    .nfp-skip { right: calc(3% + env(safe-area-inset-right, 0px)); padding: .6rem 1.2rem; font-size: 1rem; }
    .nfp-next { width: min(300px, 62vw); }
    .nfp-next-in p { display: none; }
    .nfp-next-acts button { padding: .45rem .4rem; font-size: .85rem; }
    .nfp-paused-in { max-width: 80vw; }
    .nfp-paused h2 { font-size: 1.8rem; }
    .nfp-paused p { font-size: .95rem; -webkit-line-clamp: 3; }
    .nfp-seekfx { width: 110px; height: 110px; margin-top: -55px; }
  }
  html.nf-motion #nfp.osd-mode #nfp-panel { transform-origin: bottom right; transform: translateY(10px) scale(.97); }
  html.nf-motion #nfp.osd-mode #nfp-panel.open { transform: none; }

  /* Écran de pause : les contrôles natifs s'effacent pour ne pas se superposer */
  body.nfp-pausing .videoOsdBottom, body.nfp-pausing .osdHeader, body.nfp-pausing .skinHeader,
  body.nfp-pausing .nfp-skip, body.nfp-pausing .nfp-next {
    opacity: 0 !important; pointer-events: none !important; transition: opacity .5s ease !important; }

  /* Un seul bouton « Passer l'intro » : celui de Jellyflix (bouton natif + plugin Intro Skipper masqués) */
  body.nf-video .skip-button, body.nf-video .skipIntro, body.nf-video #skipIntro,
  body.nf-video .btnSkipIntro, body.nf-video .skip-segment { display: none !important; }
  .nfp-btn { min-width: 42px; height: 42px; padding: 0 .6rem; border-radius: 999px; border: 2px solid rgba(255,255,255,.35);
    background: rgba(20,20,20,.7); color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
    gap: .3rem; font-weight: 700; font-size: .85rem; font-family: inherit; transition: border-color .2s, transform .2s, background .2s; }
  .nfp-btn:hover { border-color: #fff; transform: scale(1.07); }
  .nfp-btn.on { background: var(--nf-red, #e50914); border-color: var(--nf-red, #e50914); }
  .nfp-btn .material-icons { font-size: 1.3rem; }

  #nfp-panel { position: absolute; top: 66px; right: 18px; width: 330px; max-height: calc(100vh - 100px); overflow-y: auto;
    background: rgba(18,18,18,.96); border: 1px solid #333; border-radius: 12px; padding: 1rem 1.15rem; display: none;
    pointer-events: auto; backdrop-filter: blur(10px); box-shadow: 0 20px 60px rgba(0,0,0,.85); font-size: .9rem; }
  #nfp-panel.open { display: block; }
  .nfp-title { font-family: "Bebas Neue", Impact, sans-serif; font-size: 1.5rem; letter-spacing: 2px; color: var(--nf-red, #e50914); margin-bottom: .2rem; }
  #nfp-panel h4 { display: flex; justify-content: space-between; margin: 1rem 0 .4rem; font-size: .72rem; text-transform: uppercase;
    letter-spacing: 1px; color: #999; font-weight: 600; }
  #nfp-panel h4 b { color: #fff; letter-spacing: 0; text-transform: none; }
  .nfp-seg { display: flex; gap: .35rem; flex-wrap: wrap; }
  .nfp-sb { flex: 1; min-width: 44px; padding: .4rem .3rem; border-radius: 6px; border: 1px solid #444; background: #222; color: #ccc;
    cursor: pointer; font-size: .82rem; font-family: inherit; }
  .nfp-sb.on { background: var(--nf-red, #e50914); border-color: var(--nf-red, #e50914); color: #fff; }
  .nfp-sl { display: flex; align-items: center; gap: .6rem; margin: .3rem 0; }
  .nfp-sl span { width: 84px; color: #bbb; }
  .nfp-sl input[type=range] { flex: 1; accent-color: var(--nf-red, #e50914); }
  .nfp-row { display: flex; align-items: center; justify-content: space-between; padding: .35rem 0; cursor: pointer; }
  .nfp-row input { accent-color: var(--nf-red, #e50914); width: 18px; height: 18px; }
  .nfp-link { background: none; border: 0; color: #999; cursor: pointer; text-decoration: underline; padding: 0; font-family: inherit; }
  .nfp-keys { color: #bbb; line-height: 1.85; font-size: .85rem; }
  .nfp-keys kbd { background: #2a2a2a; border: 1px solid #444; border-radius: 4px; padding: .02rem .4rem; margin-right: .35rem;
    font-family: inherit; color: #fff; }

  .nfp-skip { position: absolute; right: 3%; bottom: 24px; transition: bottom .25s ease; background: rgba(20,20,20,.78); border: 2px solid #fff; color: #fff;
    padding: .75rem 1.7rem; font-size: 1.1rem; font-weight: 600; border-radius: 4px; cursor: pointer; display: none;
    pointer-events: auto; font-family: inherit; transition: background .2s, color .2s; }
  .nfp-skip.on { display: block; animation: nfpPop .3s ease; }
  .nfp-skip:hover { background: #fff; color: #000; }
  @keyframes nfpPop { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: none; } }

  .nfp-next { position: absolute; right: 3%; bottom: 24px; transition: bottom .25s ease; width: 380px; display: none; pointer-events: auto; border-radius: 10px; overflow: hidden;
    background: rgba(20,20,20,.94); backdrop-filter: blur(12px); border: 1px solid rgba(255,255,255,.08); box-shadow: 0 18px 50px rgba(0,0,0,.85); }
  .nfp-next.on { display: block; animation: nfpPop .35s ease; }
  .nfp-next-media { position: relative; aspect-ratio: 16 / 9; background: #000 center / cover no-repeat; cursor: pointer; }
  .nfp-next-media::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to top, rgba(0,0,0,.7), transparent 55%); }
  .nfp-next-play { position: absolute; left: 50%; top: 50%; z-index: 1; width: 60px; height: 60px; border-radius: 50%; transform: translate(-50%, -50%);
    background: rgba(0,0,0,.45); border: 2px solid #fff; display: flex; align-items: center; justify-content: center; transition: transform .2s, background .2s, border-color .2s; }
  .nfp-next-play .material-icons { font-size: 2.3rem; }
  .nfp-next-media:hover .nfp-next-play { transform: translate(-50%, -50%) scale(1.1); background: var(--nf-red, #e50914); border-color: var(--nf-red, #e50914); }
  .nfp-next-bar { position: absolute; left: 0; right: 0; bottom: 0; z-index: 1; height: 4px; background: rgba(255,255,255,.25); }
  .nfp-next-bar i { display: block; height: 100%; width: 0; background: var(--nf-red, #e50914); transition: width .4s linear; }
  .nfp-next-in { padding: .75rem .95rem .95rem; }
  .nfp-next-in small { color: #aaa; font-weight: 600; font-size: .8rem; }
  .nfp-next-in small b { display: inline; color: #fff; font-size: inherit; margin: 0; }
  .nfp-next-in > b { display: block; font-size: 1.05rem; margin: .15rem 0 .2rem; }
  .nfp-next-in p { margin: 0; color: #bbb; font-size: .82rem; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .nfp-next-acts { display: flex; gap: .5rem; margin-top: .75rem; }
  .nfp-next-acts button { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: .3rem; padding: .55rem .6rem; border-radius: 4px;
    border: 0; font: inherit; font-weight: 700; cursor: pointer; }
  .nfp-next-acts .material-icons { font-size: 1.2rem; }
  .nfp-next-acts .go { background: #fff; color: #000; }
  .nfp-next-acts .go:hover { background: rgba(255,255,255,.8); }
  .nfp-next-acts .stay { background: rgba(109,109,110,.7); color: #fff; }
  .nfp-next-acts .stay:hover { background: rgba(109,109,110,.45); }

  /* La barre de contrôle de Jellyfin passe toujours au-dessus des calques Jellyflix : le curseur de lecture reste attrapable */
  body.nf-video .videoOsdBottom { z-index: 9001 !important; }
  body.nf-video .videoOsdBottom .sliderContainer, body.nf-video .videoOsdBottom .osdPositionSlider, body.nf-video .videoOsdBottom .emby-slider,
  body.nf-video .videoOsdBottom input[type=range] { pointer-events: auto !important; touch-action: none; }
  body.nf-video #nfpl-remind, body.nf-video #nf-ntoast, body.nf-video .nfpl-toastmsg { display: none !important; }
  body.nfp-dragging .videoOsdBottom, body.nfp-dragging .osdHeader,
  body.nfp-nextup .videoOsdBottom, body.nfp-nextup .videoOsdBottom.videoOsdBottom-hidden {
    opacity: 1 !important; visibility: visible !important; transform: none !important; pointer-events: auto !important; }
  /* barre de progression Jellyflix */
  body.nf-video .nfp-native-seek { display: none !important; }
  .nfp-seek { position: relative; flex: 1 1 auto; min-width: 0; width: 100%; height: 26px; display: flex; align-items: center; cursor: pointer;
    touch-action: none; user-select: none; -webkit-tap-highlight-color: transparent; margin: .2rem 0; outline: none; }
  .nfp-seek-track { position: relative; width: 100%; height: 5px; border-radius: 3px; background: rgba(255,255,255,.28); transition: height .15s; }
  .nfp-seek:hover .nfp-seek-track, .nfp-seek.drag .nfp-seek-track, .nfp-seek:focus-visible .nfp-seek-track { height: 8px; }
  .nfp-seek-track i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; }
  .nfp-seek-hov { background: rgba(255,255,255,.35); width: 0; opacity: 0; }
  .nfp-seek.hov .nfp-seek-hov { opacity: 1; }
  .nfp-seek-fill { background: var(--nf-red, #e50914); width: 0; }
  .nfp-seek-thumb { position: absolute; top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; border-radius: 50%; background: var(--nf-red, #e50914);
    box-shadow: 0 0 0 4px rgba(0,0,0,.35); transform: scale(0); transition: transform .15s; }
  .nfp-seek:hover .nfp-seek-thumb, .nfp-seek.drag .nfp-seek-thumb { transform: scale(1); }
  .nfp-seek.drag .nfp-seek-thumb { transform: scale(1.25); }
  .nfp-seek-tip { position: absolute; bottom: 100%; margin-bottom: 6px; transform: translateX(-50%); padding: .2rem .5rem; border-radius: 4px;
    background: rgba(0,0,0,.85); color: #fff; font: 600 .82rem/1.2 "Inter", Arial, sans-serif; font-variant-numeric: tabular-nums;
    white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity .12s; }
  .nfp-seek.hov .nfp-seek-tip { opacity: 1; }
  @media (hover: none) { .nfp-seek { height: 34px; } .nfp-seek-thumb { transform: scale(1); } }
  body.nfp-dragging, body.nfp-dragging * { cursor: grabbing !important; user-select: none !important; }
  body.nfp-dragging .nfp-paused, body.nfp-dragging .nfp-next, body.nfp-dragging .nfp-skip { display: none !important; }
  body.nf-video .videoOsdBottom .osdPositionSlider { cursor: pointer; }
  /* Un seul « épisode suivant » : celui de Jellyflix */
  body.nf-video .upNextDialog, body.nf-video .upNextContainer, body.nf-video .upNextDialog-container { display: none !important; }

  .nfp-paused { position: absolute; inset: 0; opacity: 0; transition: opacity .6s; pointer-events: none;
    background: linear-gradient(to right, rgba(0,0,0,.88) 0%, rgba(0,0,0,.45) 45%, transparent 70%); }
  .nfp-paused.on { opacity: 1; }
  .nfp-paused-in { position: absolute; left: 4%; top: 50%; transform: translateY(-60%); max-width: min(560px, 50vw); }
  .nfp-paused small { color: #aaa; font-size: 1rem; }
  .nfp-paused h2 { font-size: 2.8rem; line-height: 1.05; margin: .3rem 0 .4rem; font-weight: 800; text-shadow: 2px 2px 10px rgba(0,0,0,.8); }
  .nfp-paused h3 { font-size: 1.15rem; font-weight: 600; color: #ddd; margin: 0 0 .8rem; }
  .nfp-paused p { font-size: 1.1rem; line-height: 1.5; color: #e5e5e5; margin: 0; display: -webkit-box; -webkit-line-clamp: 5;
    -webkit-box-orient: vertical; overflow: hidden; }

  .nfp-stats { position: absolute; left: 18px; top: 84px; background: rgba(0,0,0,.78); padding: .7rem .95rem; border-radius: 8px;
    font: 12px/1.65 ui-monospace, Menlo, Consolas, monospace; color: #9fe8c8; display: none; white-space: pre; pointer-events: none; }
  .nfp-stats.on { display: block; }

  .nfp-seekfx { position: absolute; top: 50%; width: 140px; height: 140px; margin-top: -70px; border-radius: 50%;
    background: rgba(255,255,255,.2); display: flex; align-items: center; justify-content: center; font-weight: 700;
    font-size: 1.15rem; opacity: 0; pointer-events: none; }
  .nfp-seekfx.left { left: 8%; } .nfp-seekfx.right { right: 8%; }
  .nfp-seekfx.go { animation: nfpRipple .6s ease-out; }
  @keyframes nfpRipple { 0% { opacity: 1; transform: scale(.6); } 100% { opacity: 0; transform: scale(1.15); } }

  .nfp-toast { position: absolute; top: 78px; left: 50%; transform: translateX(-50%); background: rgba(20,20,20,.92); color: #fff;
    padding: .5rem 1.15rem; border-radius: 999px; font-weight: 600; opacity: 0; transition: opacity .25s; pointer-events: none; }
  .nfp-toast.on { opacity: 1; }
  `;
  var st = document.createElement("style");
  st.id = "nfp-style";
  st.textContent = css;
  document.head.appendChild(st);

  /* ---------- Interface ---------- */
  function seg(grp, items, curVal) {
    return "<div class='nfp-seg' data-grp='" + grp + "'>" + items.map(function (it) {
      return "<button class='nfp-sb" + (String(it[0]) === String(curVal) ? " on" : "") + "' data-v='" + it[0] + "'>" + it[1] + "</button>";
    }).join("") + "</div>";
  }
  function slider(id, label, min, max, step, val) {
    return "<div class='nfp-sl'><span>" + label + "</span><input type='range' id='" + id + "' min='" + min + "' max='" + max +
      "' step='" + step + "' value='" + val + "'></div>";
  }

  function build() {
    if (document.getElementById("nfp")) return;
    root = document.createElement("div");
    root.id = "nfp";
    root.innerHTML =
      "<div id='nfp-panel'>" +
        "<div class='nfp-title'>JELLYFLIX \u00b7 LECTEUR</div>" +
        "<h4>Vitesse <b id='nfp-pp-sp'>1\u00d7</b></h4>" +
        seg("speed", [[0.5, "0,5\u00d7"], [0.75, "0,75\u00d7"], [1, "1\u00d7"], [1.25, "1,25\u00d7"], [1.5, "1,5\u00d7"], [2, "2\u00d7"]], 1) +
        "<h4>Format de l'image</h4>" +
        seg("fit", [["contain", "Ajust\u00e9"], ["cover", "Remplir"], ["fill", "\u00c9tir\u00e9"]], "") +
        "<h4>Image <button class='nfp-link' id='nfp-reset'>r\u00e9initialiser</button></h4>" +
        slider("nfp-br", "Luminosit\u00e9", 0.5, 1.5, 0.05, S.bright) +
        slider("nfp-ct", "Contraste", 0.5, 1.5, 0.05, S.contrast) +
        slider("nfp-sa", "Saturation", 0, 2, 0.05, S.sat) +
        "<h4>Taille des sous-titres</h4>" +
        slider("nfp-sub", "Taille", 0.7, 2, 0.1, S.sub) +
        "<h4>Minuteur de sommeil <b id='nfp-pp-sl'>d\u00e9sactiv\u00e9</b></h4>" +
        seg("sleep", [["off", "Off"], [15, "15 min"], [30, "30 min"], [60, "60 min"], ["end", "Fin"]], "off") +
        "<h4>Options</h4>" +
        "<label class='nfp-row'><span>Passer l'intro automatiquement</span><input type='checkbox' id='nfp-auto'" + (S.autoskip ? " checked" : "") + "></label>" +
        "<label class='nfp-row'><span>Encha\u00eener l'\u00e9pisode suivant</span><input type='checkbox' id='nfp-autonext'" + (S.autonext ? " checked" : "") + "></label>" +
        "<label class='nfp-row'><span>Statistiques (I)</span><input type='checkbox' id='nfp-st'></label>" +
        "<h4 class='nfp-keys-h'>Raccourcis</h4><div class='nfp-keys'>" +
          "<div><kbd>J</kbd><kbd>L</kbd>\u00b110 s &nbsp; <kbd>0-9</kbd>aller \u00e0 x0 %</div>" +
          "<div><kbd>[</kbd><kbd>]</kbd>vitesse &nbsp; <kbd>\\</kbd>1\u00d7</div>" +
          "<div><kbd>O</kbd>passer l'intro &nbsp; <kbd>A</kbd>format image</div>" +
          "<div><kbd>S</kbd>capture &nbsp; <kbd>P</kbd>PiP &nbsp; <kbd>I</kbd>stats</div>" +
          "<div>Double-clic gauche/droite : \u00b110 s</div>" +
        "</div>" +
      "</div>" +
      "<button class='nfp-skip' id='nfp-skip'>Passer l'intro</button>" +
      "<div class='nfp-next' id='nfp-next'></div>" +
      "<div class='nfp-paused' id='nfp-paused'><div class='nfp-paused-in'></div></div>" +
      "<div class='nfp-stats' id='nfp-stats'></div>" +
      "<div class='nfp-seekfx left' id='nfp-fx-l'>\u221210 s</div>" +
      "<div class='nfp-seekfx right' id='nfp-fx-r'>+10 s</div>" +
      "<div class='nfp-toast' id='nfp-toast'></div>";
    document.body.appendChild(root);
    panel = root.querySelector("#nfp-panel");

    root.querySelector("#nfp-skip").addEventListener("click", skipNow);
    root.querySelector("#nfp-next").addEventListener("click", function (e) {
      if (e.target.closest("[data-nx=stay]")) { nextState.dismissed = cur.id; hideNext(); return; }
      if (e.target.closest("[data-nx=go]") || e.target.closest(".nfp-next-media")) goNext();
    });

    panel.addEventListener("click", function (e) {
      var b = e.target.closest(".nfp-sb");
      if (!b) return;
      var grp = b.parentNode.getAttribute("data-grp"), v = b.getAttribute("data-v");
      b.parentNode.querySelectorAll(".nfp-sb").forEach(function (x) { x.classList.toggle("on", x === b); });
      if (grp === "speed") setSpeed(parseFloat(v));
      if (grp === "fit") { S.fit = v; apply(); toast("Format : " + b.textContent); }
      if (grp === "sleep") setSleep(v === "off" || v === "end" ? v : parseInt(v, 10));
    });
    function bindRange(id, key, lsKey) {
      panel.querySelector(id).addEventListener("input", function (e) {
        S[key] = parseFloat(e.target.value); LS.set(lsKey, S[key]); apply();
      });
    }
    bindRange("#nfp-br", "bright", "nf_bright");
    bindRange("#nfp-ct", "contrast", "nf_contrast");
    bindRange("#nfp-sa", "sat", "nf_sat");
    bindRange("#nfp-sub", "sub", "nf_sub");
    panel.querySelector("#nfp-reset").addEventListener("click", function () {
      S.bright = S.contrast = S.sat = 1;
      ["nfp-br", "nfp-ct", "nfp-sa"].forEach(function (i) { panel.querySelector("#" + i).value = 1; });
      LS.set("nf_bright", 1); LS.set("nf_contrast", 1); LS.set("nf_sat", 1);
      apply();
    });
    panel.querySelector("#nfp-auto").addEventListener("change", function (e) {
      S.autoskip = e.target.checked; LS.set("nf_autoskip", S.autoskip ? "1" : "0");
    });
    panel.querySelector("#nfp-autonext").addEventListener("change", function (e) {
      S.autonext = e.target.checked; LS.set("nf_autonext", S.autonext ? "1" : "0");
    });
    panel.querySelector("#nfp-st").addEventListener("change", function (e) { setStats(e.target.checked); });
  }

  /* ---------- Boutons Jellyflix : placés DANS la barre de contrôle native ---------- */
  function makeBar() {
    var bar = document.createElement("div");
    bar.id = "nfp-bar";
    bar.className = "nfp-bar";
    bar.innerHTML =
      "<button class='nfp-btn' id='nfp-b-speed' title='Vitesse ([ et ])'><span class='material-icons'>speed</span><span id='nfp-speedtxt'>1\u00d7</span></button>" +
      "<button class='nfp-btn' id='nfp-b-shot' title='Capture d&#39;\u00e9cran (S)'><span class='material-icons'>photo_camera</span></button>" +
      "<button class='nfp-btn' id='nfp-b-pip' title='Picture-in-Picture (P)'><span class='material-icons'>picture_in_picture_alt</span></button>" +
      "<button class='nfp-btn' id='nfp-b-sleep' title='Minuteur de sommeil' style='display:none'><span class='material-icons'>bedtime</span><span id='nfp-sleeptxt'></span></button>" +
      "<button class='nfp-btn' id='nfp-b-panel' title='R\u00e9glages du lecteur (G)'><span class='material-icons'>tune</span></button>";
    if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled) bar.querySelector("#nfp-b-pip").style.display = "none";
    bar.querySelector("#nfp-b-speed").addEventListener("click", function () { cycleSpeed(); });
    bar.querySelector("#nfp-b-shot").addEventListener("click", shot);
    bar.querySelector("#nfp-b-pip").addEventListener("click", pip);
    bar.querySelector("#nfp-b-panel").addEventListener("click", togglePanel);
    bar.querySelector("#nfp-b-sleep").addEventListener("click", function () { setSleep("off"); });
    // état courant (si la barre native a été recréée par Jellyfin)
    bar.querySelector("#nfp-speedtxt").textContent = speedTxt(S.speed);
    bar.querySelector("#nfp-b-speed").classList.toggle("on", S.speed !== 1);
    var sl = bar.querySelector("#nfp-b-sleep"), on = !!(S.sleepAt || S.sleepEnd);
    sl.style.display = on ? "inline-flex" : "none";
    sl.classList.toggle("on", on);
    return bar;
  }

  function mountBar() {
    if (!root) return;
    var bar = document.getElementById("nfp-bar") || makeBar();
    var host = document.querySelector(".videoOsdBottom .buttons");
    if (host) {
      if (bar.parentNode !== host) {
        var ref = host.querySelector(".btnVideoOsdSettings");
        host.insertBefore(bar, ref && ref.parentNode === host ? ref : null);
      }
      bar.classList.add("in-osd");
      root.classList.add("osd-mode");
    } else {
      if (bar.parentNode !== root) root.insertBefore(bar, root.firstChild);
      bar.classList.remove("in-osd");
      root.classList.remove("osd-mode");
    }
  }

  function togglePanel() { if (panel) panel.classList.toggle("open"); wake(); }

  function toast(msg) {
    var t = document.getElementById("nfp-toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove("on"); }, 1700);
  }

  /* ---------- Cluster : apparaît au mouvement, disparaît au repos ---------- */
  function wake() {
    if (!inPlayer() || !root) return;
    var pv = vid();
    if (document.getElementById("nfp-paused") && document.getElementById("nfp-paused").classList.contains("on")) hidePaused();
    if (pv && pv.paused && !pv.ended && !introState.hold) {
      clearTimeout(pauseT);
      pauseT = setTimeout(showPaused, 5000);
    }
    root.classList.add("show");
    clearTimeout(idleT);
    idleT = setTimeout(function () {
      if (panel && panel.classList.contains("open")) return;
      root.classList.remove("show");
    }, 3500);
  }
  ["mousemove", "pointerdown", "touchstart", "keydown"].forEach(function (ev) {
    document.addEventListener(ev, wake, true);
  });
  document.addEventListener("click", function (e) {
    if (panel && panel.classList.contains("open") && !e.target.closest("#nfp-panel") && !e.target.closest("#nfp-b-panel")) {
      panel.classList.remove("open");
    }
  }, true);

  /* ---------- Actions ---------- */
  function seek(d) {
    var v = vid();
    if (!v) return;
    v.currentTime = Math.max(0, Math.min((v.duration || 1e9), v.currentTime + d));
  }
  function seekFx(side, d) {
    var el = document.getElementById(side === "l" ? "nfp-fx-l" : "nfp-fx-r");
    if (!el) return;
    el.textContent = (d < 0 ? "\u2212" : "+") + Math.abs(d) + " s";
    el.classList.remove("go");
    void el.offsetWidth;
    el.classList.add("go");
  }
  function setSpeed(x) {
    var v = vid();
    x = Math.max(0.25, Math.min(3, Math.round(x * 100) / 100));
    S.speed = x;
    if (v) v.playbackRate = x;
    var t = speedTxt(x);
    var a = document.getElementById("nfp-speedtxt"); if (a) a.textContent = t;
    var b = document.getElementById("nfp-pp-sp"); if (b) b.textContent = t;
    var btn = document.getElementById("nfp-b-speed"); if (btn) btn.classList.toggle("on", x !== 1);
    if (panel) panel.querySelectorAll("[data-grp='speed'] .nfp-sb").forEach(function (s) {
      s.classList.toggle("on", parseFloat(s.getAttribute("data-v")) === x);
    });
    toast("Vitesse " + t);
  }
  function cycleSpeed() {
    var list = [0.5, 0.75, 1, 1.25, 1.5, 2], i = list.indexOf(S.speed);
    setSpeed(list[(i + 1) % list.length]);
  }
  function cycleFit() {
    var order = ["contain", "cover", "fill"], names = { contain: "Ajust\u00e9", cover: "Remplir", fill: "\u00c9tir\u00e9" };
    var i = order.indexOf(S.fit);
    S.fit = order[(i + 1) % order.length];
    apply();
    toast("Format : " + names[S.fit]);
    if (panel) panel.querySelectorAll("[data-grp='fit'] .nfp-sb").forEach(function (s) {
      s.classList.toggle("on", s.getAttribute("data-v") === S.fit);
    });
  }
  function apply() {
    var v = vid();
    document.documentElement.style.setProperty("--nf-sub", S.sub);
    if (!v) return;
    var changed = S.bright !== 1 || S.contrast !== 1 || S.sat !== 1;
    v.style.filter = changed ? "brightness(" + S.bright + ") contrast(" + S.contrast + ") saturate(" + S.sat + ")" : "";
    if (S.fit !== "auto") v.style.objectFit = S.fit;
  }
  function pip() {
    var v = vid();
    if (!v) return;
    try {
      if (document.pictureInPictureElement) document.exitPictureInPicture();
      else if (v.requestPictureInPicture) v.requestPictureInPicture();
    } catch (e) { toast("Picture-in-Picture indisponible"); }
  }
  function shot() {
    var v = vid();
    if (!v || !v.videoWidth) return;
    try {
      var c = document.createElement("canvas");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      c.toBlob(function (b) {
        if (!b) { toast("Capture impossible"); return; }
        var u = URL.createObjectURL(b), a = document.createElement("a");
        var name = "Jellyflix-" + ((cur.item && cur.item.Name) || "capture") + "-" + fmt(v.currentTime).replace(/:/g, "-") + ".png";
        a.href = u;
        a.download = name.replace(/[\\/:*?"<>|]/g, "_");
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
        toast("Capture enregistr\u00e9e");
      }, "image/png");
    } catch (e) { toast("Capture impossible"); }
  }
  function setStats(on) {
    S.stats = on;
    var el = document.getElementById("nfp-stats");
    if (el) el.classList.toggle("on", on);
    var cb = document.getElementById("nfp-st"); if (cb) cb.checked = on;
  }

  /* ---------- Minuteur de sommeil ---------- */
  function setSleep(mode) {
    S.sleepAt = 0; S.sleepEnd = false; S.sleepFading = false;
    var label = "d\u00e9sactiv\u00e9";
    if (typeof mode === "number") { S.sleepAt = Date.now() + mode * 60000; label = mode + " min"; toast("Pause dans " + mode + " min"); }
    else if (mode === "end") { S.sleepEnd = true; label = "fin de l'\u00e9pisode"; toast("Pause \u00e0 la fin"); }
    else toast("Minuteur d\u00e9sactiv\u00e9");
    var l = document.getElementById("nfp-pp-sl"); if (l) l.textContent = label;
    var b = document.getElementById("nfp-b-sleep");
    if (b) { b.style.display = (S.sleepAt || S.sleepEnd) ? "inline-flex" : "none"; b.classList.toggle("on", !!(S.sleepAt || S.sleepEnd)); }
    if (panel) panel.querySelectorAll("[data-grp='sleep'] .nfp-sb").forEach(function (s) {
      var v = s.getAttribute("data-v");
      s.classList.toggle("on", (mode === "off" && v === "off") || (mode === "end" && v === "end") || (typeof mode === "number" && String(mode) === v));
    });
  }
  function sleepTick(v) {
    var txt = document.getElementById("nfp-sleeptxt");
    if (S.sleepAt) {
      var left = Math.max(0, S.sleepAt - Date.now());
      if (txt) txt.textContent = Math.ceil(left / 60000) + " min";
      if (left <= 0 && !S.sleepFading && v) {
        S.sleepFading = true;
        var vol0 = v.volume, steps = 20, n = 0;
        var iv = setInterval(function () {
          n++; v.volume = Math.max(0, vol0 * (1 - n / steps));
          if (n >= steps) { clearInterval(iv); v.pause(); v.volume = vol0; setSleep("off"); toast("Bonne nuit \ud83c\udf19"); }
        }, 250);
      }
    } else if (S.sleepEnd && v && v.duration && v.duration - v.currentTime < 1.5 && !v.paused) {
      v.pause(); setSleep("off"); toast("Bonne nuit \ud83c\udf19");
    } else if (txt) txt.textContent = "fin";
  }

  /* ---------- Lecture en cours : session, segments, épisode suivant ---------- */
  function pollNow() {
    var a = api();
    if (!a || !a.deviceId) return;
    a.getJSON(a.getUrl("Sessions", { DeviceId: a.deviceId() })).then(function (list) {
      var s = (list || []).filter(function (x) { return x.NowPlayingItem; })[0];
      var id = s && s.NowPlayingItem && s.NowPlayingItem.Id;
      if (id && id !== cur.id) loadItem(id);
    }).catch(function () {});
  }

  function loadItem(id) {
    var a = api(), uid = a.getCurrentUserId();
    cur = { id: id, item: null, segs: [], next: null };
    hideSkip(); hideNext(); hidePaused();
    S.speed = 1; setSpeedSilent();

    a.getItem(uid, id).then(function (it) {
      if (cur.id !== id) return;
      cur.item = it;
      // Chapitres de secours si aucun segment n'est fourni par le serveur
      var chapSegs = [];
      (it.Chapters || []).forEach(function (c, i, arr) {
        if (/intro|opening|g[e\u00e9]n[e\u00e9]rique de d[e\u00e9]but|^op\b/i.test(c.Name || "")) {
          var end = arr[i + 1] ? arr[i + 1].StartPositionTicks : null;
          if (end) chapSegs.push({ type: "Intro", start: c.StartPositionTicks / 1e7, end: end / 1e7 });
        }
      });
      cur.chapSegs = chapSegs;
      if (it.Type === "Episode" && it.SeriesId) {
        a.getJSON(a.getUrl("Shows/" + it.SeriesId + "/Episodes", {
          UserId: uid, StartItemId: id, Limit: 2, ImageTypeLimit: 1, EnableImageTypes: "Primary", Fields: "Overview"
        })).then(function (r) {
          if (cur.id === id && r.Items && r.Items[1]) cur.next = r.Items[1];
        }).catch(function () {});
      }
    }).catch(function () {});

    a.getJSON(a.getUrl("MediaSegments/" + id)).then(function (r) {
      if (cur.id !== id) return;
      cur.segs = (r.Items || []).map(function (x) {
        return { type: x.Type, start: x.StartTicks / 1e7, end: x.EndTicks / 1e7 };
      }).filter(function (x) { return x.end > x.start; });
    }).catch(function () {});
  }
  function setSpeedSilent() {
    var a = document.getElementById("nfp-speedtxt"); if (a) a.textContent = "1\u00d7";
    var btn = document.getElementById("nfp-b-speed"); if (btn) btn.classList.remove("on");
  }

  var SEGTXT = { Intro: "Passer l'intro", Recap: "Passer le r\u00e9sum\u00e9", Outro: "Passer le g\u00e9n\u00e9rique",
                 Preview: "Passer l'aper\u00e7u", Commercial: "Passer la pub" };
  var activeSeg = null;

  function segTick(v) {
    var t = v.currentTime, segs = (cur.segs && cur.segs.length) ? cur.segs : (cur.chapSegs || []);
    var hit = null;
    for (var i = 0; i < segs.length; i++) {
      if (t >= segs[i].start - 0.2 && t < segs[i].end - 0.6) { hit = segs[i]; break; }
    }
    if (hit && S.autoskip && !hit.done && (hit.type === "Intro" || hit.type === "Recap")) {
      hit.done = true; v.currentTime = hit.end; toast(SEGTXT[hit.type] || "Pass\u00e9"); hit = null;
    }
    if (hit && hit.type === "Outro" && cur.next) hit = null;
    var btn = document.getElementById("nfp-skip");
    if (!btn) return;
    if (hit) {
      if (activeSeg !== hit) { activeSeg = hit; btn.textContent = SEGTXT[hit.type] || "Passer"; }
      btn.classList.add("on");
    } else { activeSeg = null; btn.classList.remove("on"); }
  }
  function hideSkip() { activeSeg = null; var b = document.getElementById("nfp-skip"); if (b) b.classList.remove("on"); }
  function skipNow() {
    var v = vid();
    if (v && activeSeg) { v.currentTime = activeSeg.end; hideSkip(); }
    else toast("Rien \u00e0 passer ici");
  }

  var NEXT_COUNT = 12;   // secondes de compte à rebours
  var nextState = { dismissed: null, went: null };

  // moment où la carte apparaît : début du générique (segment « Outro ») sinon 25 s avant la fin
  function nextFrom(v) {
    var segs = (cur.segs && cur.segs.length) ? cur.segs : [];
    for (var i = 0; i < segs.length; i++) {
      if (segs[i].type === "Outro" && segs[i].start > v.duration * 0.6) return { at: segs[i].start, outro: true };
    }
    return { at: Math.max(0, v.duration - 25), outro: false };
  }

  function nextTick(v) {
    var box = document.getElementById("nfp-next");
    if (!box) return;
    if (!cur.next || !(v.duration > 120) || nextState.dismissed === cur.id) { box.classList.remove("on"); document.body.classList.remove("nfp-nextup"); return; }
    var t = v.currentTime, rem = v.duration - t, f = nextFrom(v);
    if (t < f.at || rem <= 0.4) { box.classList.remove("on"); document.body.classList.remove("nfp-nextup"); return; }
    var n = cur.next;
    if (box.getAttribute("data-id") !== n.Id) {
      var a = api();
      var img = n.ImageTags && n.ImageTags.Primary ? a.getImageUrl(n.Id, { type: "Primary", maxWidth: 640, tag: n.ImageTags.Primary }) : "";
      box.innerHTML =
        '<div class="nfp-next-media" style="' + (img ? "background-image:url(\'" + img + "\')" : "") + '"><span class="nfp-next-play"><span class="material-icons">play_arrow</span></span>' +
          '<div class="nfp-next-bar"><i></i></div></div>' +
        '<div class="nfp-next-in"><small class="nfp-next-cd">\u00c9pisode suivant</small><b>' +
          (n.ParentIndexNumber != null ? "S" + n.ParentIndexNumber + ":E" + n.IndexNumber + " \u00b7 " : "") + esc(n.Name) + "</b>" +
          (n.Overview ? "<p>" + esc(n.Overview) + "</p>" : "") +
          '<div class="nfp-next-acts"><button type="button" class="go" data-nx="go"><span class="material-icons">skip_next</span>\u00c9pisode suivant</button>' +
          '<button type="button" class="stay" data-nx="stay">' + (f.outro ? "Regarder le g\u00e9n\u00e9rique" : "Masquer") + "</button></div></div>";
      box.setAttribute("data-id", n.Id);
    }
    box.classList.add("on");
    document.body.classList.add("nfp-nextup");
    // compte à rebours (suit la vidéo : il s'arrête si on met en pause)
    var total = Math.min(NEXT_COUNT, Math.max(1, v.duration - f.at - 0.5));
    var left = Math.max(0, Math.ceil(total - (t - f.at)));
    var bar = box.querySelector(".nfp-next-bar i"), cd = box.querySelector(".nfp-next-cd");
    if (bar) bar.style.width = Math.min(100, (t - f.at) / total * 100) + "%";
    if (cd) cd.innerHTML = S.autonext ? (left > 0 ? "\u00c9pisode suivant dans <b>" + left + " s</b>" : "Lancement\u2026") : "\u00c9pisode suivant";
    if (S.autonext && left <= 0 && !v.paused && nextState.went !== cur.id) { nextState.went = cur.id; goNext(); }
  }
  function hideNext() {
    var b = document.getElementById("nfp-next");
    if (b) { b.classList.remove("on"); b.removeAttribute("data-id"); }
    document.body.classList.remove("nfp-nextup");
  }
  function goNext() {
    var n = cur.next;
    nextState.went = cur.id;
    hideNext();
    var btn = document.querySelector(".btnNextTrack:not(.hide), .btnNext:not(.hide)");
    if (btn && !btn.disabled) { btn.click(); return; }
    if (!n) { toast("Impossible de passer au suivant"); return; }
    var a = api();
    a.getJSON(a.getUrl("Sessions", { DeviceId: a.deviceId() })).then(function (list) {
      var s0 = (list || [])[0];
      if (!s0) throw new Error("no session");
      return a.ajax({ type: "POST", url: a.getUrl("Sessions/" + s0.Id + "/Playing", { playCommand: "PlayNow", itemIds: n.Id, startPositionTicks: 0 }) });
    }).catch(function () { toast("Impossible de passer au suivant"); });
  }

  /* ---------- Écran de pause ---------- */
  function onPause() {
    if (introState.hold) return;
    clearTimeout(pauseT);
    var v = vid();
    if (!v || v.ended || v.currentTime < 1) return;
    pauseT = setTimeout(showPaused, 3500);
  }
  function onPlay() { clearTimeout(pauseT); hidePaused(); }
  function showPaused() {
    var el = document.getElementById("nfp-paused"), it = cur.item;
    var v = vid();
    if (!el || !it || !v || !v.paused) return;
    var isEp = it.Type === "Episode";
    var title = isEp ? (it.SeriesName || it.Name) : it.Name;
    var sub = isEp ? ("S" + (it.ParentIndexNumber != null ? it.ParentIndexNumber : "?") + ":E" + (it.IndexNumber != null ? it.IndexNumber : "?") + " \u00b7 " + it.Name)
                   : [it.ProductionYear, it.OfficialRating].filter(Boolean).join(" \u00b7 ");
    el.querySelector(".nfp-paused-in").innerHTML =
      "<small>Vous regardez</small><h2>" + esc(title) + "</h2>" + (sub ? "<h3>" + esc(sub) + "</h3>" : "") +
      (it.Overview ? "<p>" + esc(it.Overview) + "</p>" : "");
    el.classList.add("on");
    document.body.classList.add("nfp-pausing");
    if (panel) panel.classList.remove("open");
  }
  function hidePaused() {
    var el = document.getElementById("nfp-paused");
    if (el) el.classList.remove("on");
    document.body.classList.remove("nfp-pausing");
  }

  /* ---------- Statistiques ---------- */
  function statsTick(v) {
    var el = document.getElementById("nfp-stats");
    if (!el || !S.stats) return;
    var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
    var buf = 0;
    try { for (var i = 0; i < v.buffered.length; i++) if (v.currentTime >= v.buffered.start(i) && v.currentTime <= v.buffered.end(i)) buf = v.buffered.end(i) - v.currentTime; } catch (e) {}
    var rem = ((v.duration || 0) - v.currentTime) / (v.playbackRate || 1);
    var end = new Date(Date.now() + rem * 1000);
    el.textContent =
      "Vid\u00e9o      " + v.videoWidth + "\u00d7" + v.videoHeight + "\n" +
      "Affichage  " + v.clientWidth + "\u00d7" + v.clientHeight + "\n" +
      "Vitesse    " + speedTxt(v.playbackRate) + "\n" +
      "Volume     " + Math.round(v.volume * 100) + (v.muted ? " % (muet)" : " %") + "\n" +
      "Tampon     " + buf.toFixed(1) + " s\n" +
      (q ? "Images     " + q.droppedVideoFrames + " perdues / " + q.totalVideoFrames + "\n" : "") +
      "Position   " + fmt(v.currentTime) + " / " + fmt(v.duration) + "\n" +
      "Fin \u00e0     " + pad(end.getHours()) + ":" + pad(end.getMinutes());
  }

  /* ---------- Intro Jellyflix au démarrage d'un film / épisode ---------- */
  function maybeIntro(v) {
    if (LS.get("nf_intro_play", "1") === "0" || !window.nfPlayIntro) return;
    if (v.currentTime > 30) return;                       // reprise en cours de film : pas d'intro
    var now = Date.now();
    if (now - introState.last < 30000) return;            // évite les doublons
    introState.last = now;
    introState.hold = true;
    try { v.pause(); } catch (e) {}
    window.nfPlayIntro({ mode: "play", container: v.parentElement, onDone: function () {
      introState.hold = false;
      try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    } });
  }

  /* ---------- Vidéo : écouteurs posés une seule fois ---------- */
  function bindVideo(v) {
    if (v.__nfp) return;
    v.__nfp = true;
    v.addEventListener("pause", onPause);
    v.addEventListener("play", onPlay);
    v.addEventListener("seeking", hidePaused);
    v.addEventListener("loadedmetadata", function () { apply(); });
    v.addEventListener("loadstart", function () { introState.pending = true; });
    v.addEventListener("play", function () { if (introState.hold && window.nfStopIntro) window.nfStopIntro(); });
    v.addEventListener("playing", function () {
      if (!introState.pending) return;
      introState.pending = false;
      maybeIntro(v);
    });
    if (!v.paused && v.readyState >= 3 && v.currentTime < 30) maybeIntro(v);  // déjà lancée avant le branchement
    else if (v.readyState < 3) introState.pending = true;
    apply();
  }

  /* ---------- Barre de progression Jellyflix ----------
     Le curseur natif ne se faisait pas glisser : on affiche notre propre barre à sa place.
     La position vient du curseur natif (toujours juste, même en transcodage) et la recherche
     passe par lui (événement « change » écouté par Jellyfin) : la lecture reste gérée par Jellyfin. */
  var seek = { el: null, native: null, drag: false, f: 0, hoverF: -1, pid: null };

  function nativeSlider() { return document.querySelector(".videoOsdBottom .osdPositionSlider"); }
  function nativeFrac(n) {
    var min = parseFloat(n.min) || 0, max = parseFloat(n.max);
    if (isNaN(max) || max <= min) max = 100;
    return Math.min(1, Math.max(0, ((parseFloat(n.value) || 0) - min) / (max - min)));
  }
  function totalSec() {
    var it = cur.item, v = vid();
    if (it && it.RunTimeTicks) return it.RunTimeTicks / 1e7;
    return v && v.duration > 0 && isFinite(v.duration) ? v.duration : 0;
  }

  function mountSeek() {
    var n = nativeSlider();
    if (!n) return;
    var box = n.closest(".sliderContainer") || n.parentElement;
    if (!seek.el) {
      seek.el = document.createElement("div");
      seek.el.className = "nfp-seek";
      seek.el.innerHTML = '<div class="nfp-seek-track"><i class="nfp-seek-hov"></i><i class="nfp-seek-fill"></i>' +
        '<span class="nfp-seek-thumb"></span></div><span class="nfp-seek-tip"></span>';
      bindSeek(seek.el);
    }
    seek.native = n;
    if (seek.el.parentNode !== box.parentNode || seek.el.previousSibling !== box) box.parentNode.insertBefore(seek.el, box.nextSibling);
    box.classList.add("nfp-native-seek");
  }

  function seekFracAt(e) {
    var r = seek.el.querySelector(".nfp-seek-track").getBoundingClientRect();
    return r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
  }
  function paintSeek() {
    if (!seek.el || !seek.native) return;
    var f = seek.drag ? seek.f : nativeFrac(seek.native);
    seek.el.querySelector(".nfp-seek-fill").style.width = (f * 100) + "%";
    seek.el.querySelector(".nfp-seek-thumb").style.left = (f * 100) + "%";
    var hf = seek.drag ? seek.f : seek.hoverF;
    var hov = seek.el.querySelector(".nfp-seek-hov"), tip = seek.el.querySelector(".nfp-seek-tip");
    if (hf >= 0) {
      hov.style.width = (hf * 100) + "%";
      var tot = totalSec();
      tip.textContent = tot ? fmt(hf * tot) : Math.round(hf * 100) + " %";
      tip.style.left = (hf * 100) + "%";
      seek.el.classList.add("hov");
    } else seek.el.classList.remove("hov");
    seek.el.classList.toggle("drag", seek.drag);
  }
  function commitSeek(f) {
    var n = seek.native;
    if (n) {
      var min = parseFloat(n.min) || 0, max = parseFloat(n.max);
      if (isNaN(max) || max <= min) max = 100;
      n.value = String(min + f * (max - min));
      n.dispatchEvent(new Event("input", { bubbles: true }));
      n.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      var v = vid();
      if (v && v.duration) v.currentTime = f * v.duration;
    }
  }
  function bindSeek(el) {
    el.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      seek.drag = true;
      seek.pid = e.pointerId;
      seek.f = seekFracAt(e);
      try { el.setPointerCapture(e.pointerId); } catch (x) {}
      document.body.classList.add("nfp-dragging");
      paintSeek();
    });
    el.addEventListener("pointermove", function (e) {
      if (seek.drag && e.pointerId === seek.pid) seek.f = seekFracAt(e);
      else if (e.pointerType === "mouse") seek.hoverF = seekFracAt(e);
      paintSeek();
      wake();
    });
    el.addEventListener("pointerleave", function () { if (!seek.drag) { seek.hoverF = -1; paintSeek(); } });
    function end(e) {
      if (!seek.drag || (e.pointerId != null && e.pointerId !== seek.pid)) return;
      seek.drag = false;
      try { el.releasePointerCapture(seek.pid); } catch (x) {}
      document.body.classList.remove("nfp-dragging");
      if (e.type !== "pointercancel" || seek.f >= 0) commitSeek(seek.f);
      seek.hoverF = e.pointerType === "mouse" ? seekFracAt(e) : -1;
      paintSeek();
      wake();
    }
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", function (e) { if (seek.drag) end(e); });
    // clavier : flèches sur la barre
    el.tabIndex = 0;
    el.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        var v = vid();
        if (v) v.currentTime = Math.max(0, v.currentTime + (e.key === "ArrowLeft" ? -10 : 10));
      }
    });
  }

  /* ---------- Carte « Épisode suivant » / « Passer » collées juste au-dessus de la barre du bas ---------- */
  function anchorOverOsd() {
    if (!inPlayer() || !root) return;
    var osd = document.querySelector(".videoOsdBottom");
    var r = osd ? osd.getBoundingClientRect() : null;
    // haut réel de la barre (sa zone de dégradé est transparente : on vise la ligne des contrôles)
    var ctrl = osd && (osd.querySelector(".osdControls") || osd);
    var top = ctrl ? ctrl.getBoundingClientRect().top : window.innerHeight;
    var visible = r && r.height > 0 && getComputedStyle(osd).opacity !== "0" && top < window.innerHeight - 4;
    var bottom = (visible ? Math.max(16, window.innerHeight - top + 14) : 24) + "px";
    var nx = document.getElementById("nfp-next"), sk = document.getElementById("nfp-skip");
    if (nx && nx.style.bottom !== bottom) nx.style.bottom = bottom;
    if (sk && sk.style.bottom !== bottom) sk.style.bottom = bottom;
  }
  (function loop() {
    if (inPlayer()) { anchorOverOsd(); paintSeek(); }
    requestAnimationFrame(loop);
  })();

  /* ---------- Double tape (mobile) : ±10 s sur les côtés ---------- */
  var lastTap = { t: 0, side: "" }, lastTouchEnd = 0;
  document.addEventListener("touchend", function (e) {
    lastTouchEnd = Date.now();
    if (!inPlayer() || !e.changedTouches || e.changedTouches.length !== 1) return;
    if (e.target.closest && e.target.closest("button, input, select, .videoOsdBottom, .osdHeader, .skinHeader, #nfp-panel, .nfp-next, .nfp-skip, .dialog, .actionSheet")) return;
    var x = e.changedTouches[0].clientX / window.innerWidth;
    var side = x < 0.35 ? "l" : x > 0.65 ? "r" : "";
    var now = Date.now();
    if (side && lastTap.side === side && now - lastTap.t < 320) {
      if (e.cancelable) e.preventDefault();
      var d = side === "l" ? -10 : 10;
      seek(d); seekFx(side, d);
      lastTap = { t: 0, side: "" };
      return;
    }
    lastTap = { t: now, side: side };
  }, { capture: true, passive: false });

  /* ---------- Double-clic : ±10 s sur les côtés ---------- */
  document.addEventListener("dblclick", function (e) {
    if (!inPlayer()) return;
    if (Date.now() - lastTouchEnd < 700) return;   // déjà géré par le double tape
    if (e.target.closest("button, input, select, .videoOsdBottom, .skinHeader, #nfp-panel, .nfp-next, .nfp-skip, .dialog, .actionSheet")) return;
    var x = e.clientX / window.innerWidth;
    if (x < 0.35) { e.preventDefault(); e.stopPropagation(); seek(-10); seekFx("l", -10); }
    else if (x > 0.65) { e.preventDefault(); e.stopPropagation(); seek(10); seekFx("r", 10); }
  }, true);

  /* ---------- Raccourcis clavier ---------- */
  document.addEventListener("keydown", function (e) {
    if (!inPlayer() || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    var v = vid();
    if (!v) return;
    var k = e.key;
    if (k === "j" || k === "J") { seek(-10); seekFx("l", -10); }
    else if (k === "l" || k === "L") { seek(10); seekFx("r", 10); }
    else if (k === "[") setSpeed(S.speed - 0.25);
    else if (k === "]") setSpeed(S.speed + 0.25);
    else if (k === "\\") setSpeed(1);
    else if (/^[0-9]$/.test(k) && v.duration) { v.currentTime = v.duration * (parseInt(k, 10) / 10); toast(parseInt(k, 10) * 10 + " %"); }
    else if (k === "i" || k === "I") setStats(!S.stats);
    else if (k === "p" || k === "P") pip();
    else if (k === "s" || k === "S") shot();
    else if (k === "a" || k === "A") cycleFit();
    else if (k === "o" || k === "O") skipNow();
    else if (k === "g" || k === "G") togglePanel();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  /* ---------- Boucle principale ---------- */
  var wasIn = false;
  setInterval(function () {
    var inP = inPlayer();
    document.body.classList.toggle("nf-video", inP);
    if (!inP) {
      if (wasIn) { wasIn = false; cur = { id: null, item: null, segs: [], next: null }; hideSkip(); hideNext(); hidePaused(); clearTimeout(pauseT); if (panel) panel.classList.remove("open"); }
      return;
    }
    wasIn = true;
    build();
    mountBar();
    mountSeek();
    var v = vid();
    if (!v) return;
    bindVideo(v);
    tickN++;
    if (tickN % 10 === 1) pollNow();   // ~ toutes les 4 s
    segTick(v);
    nextTick(v);
    statsTick(v);
    if (tickN % 3 === 0) sleepTick(v);
  }, 400);
})();
