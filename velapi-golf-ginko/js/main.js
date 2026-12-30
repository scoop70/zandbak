(function () {
  "use strict";
  var I18N = window.I18N, CONFIG = window.SITE_CONFIG || {};
  var LANGS = ["nl", "en", "de", "fr", "es"], FALLBACK = "nl", STORE = "velapi-lang";
  var root = document.documentElement;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var current;
  root.classList.add("js");

  /* ---------- Taal ---------- */
  function t(key) {
    return key.split(".").reduce(function (o, k) { return o == null ? o : o[k]; }, I18N[current]);
  }
  function read() { try { return localStorage.getItem(STORE); } catch (e) { return null; } }
  function save(l) { try { localStorage.setItem(STORE, l); } catch (e) { /* privémodus */ } }

  function firstLang() {
    var wanted = [new URLSearchParams(location.search).get("lang"), read()]
      .concat((navigator.languages || []).map(function (l) { return l.slice(0, 2).toLowerCase(); }));
    return wanted.filter(function (l) { return LANGS.indexOf(l) > -1; })[0] || FALLBACK;
  }

  function setLang(lang) {
    current = lang;
    root.lang = lang;
    document.title = t("meta.title");
    $$("[data-i18n]").forEach(function (el) { el.textContent = t(el.dataset.i18n); });
    // data-i18n-attr="aria-label:ui.back;title:ui.back"
    $$("[data-i18n-attr]").forEach(function (el) {
      el.dataset.i18nAttr.split(";").forEach(function (pair) {
        var p = pair.split(":");
        el.setAttribute(p[0], t(p[1]));
      });
    });
    $$("[data-lang]").forEach(function (b) {
      var on = b.dataset.lang === lang;
      b.setAttribute("aria-checked", on);
      if (on) {
        $(".lang__btn use").setAttribute("href", "#f-" + lang);
        $(".lang__name").textContent = b.textContent.trim();
        $(".lang__code").textContent = lang.toUpperCase();
      }
    });
    applyConfig();
    labelMenu();
  }

  function chooseLang(lang) {
    save(lang);
    var url = new URL(location.href);
    url.searchParams.set("lang", lang);
    try { history.replaceState(null, "", url); } catch (e) { /* file:// */ }
    setLang(lang);
  }

  /* ---------- Gegevens uit config.js ---------- */
  function applyConfig() {
    var wifi = CONFIG.wifi || {};
    $$("[data-wifi]").forEach(function (el) {
      var v = wifi[el.dataset.wifi];
      el.textContent = v || t("wifi.ask");
      el.classList.toggle("is-set", !!v);
    });
    var box = $("[data-airco]");
    if (CONFIG.aircoVideo) {
      if (!$("video", box)) {
        var v = document.createElement("video");
        v.src = CONFIG.aircoVideo; v.controls = true; v.playsInline = true; v.preload = "metadata";
        box.textContent = ""; box.appendChild(v); box.classList.add("has-video");
      }
      $("video", box).setAttribute("aria-label", t("airco.title"));
      $("[data-airco-cap]").textContent = t("airco.caption");
    }
    var rev = CONFIG.reviews || {}, btns = $("[data-reviews]");
    btns.textContent = "";
    [["google", "Google"], ["airbnb", "Airbnb"]].forEach(function (r) {
      if (!/^https:\/\//.test(rev[r[0]] || "")) return;
      var a = document.createElement("a");
      a.className = "btn btn--sage"; a.href = rev[r[0]]; a.target = "_blank"; a.rel = "noopener";
      a.textContent = r[1];
      a.setAttribute("aria-label", r[1] + " (" + t("ui.newTab") + ")");
      btns.appendChild(a);
    });
  }

  /* ---------- Mobiel menu ---------- */
  var navBtn = $(".nav__btn"), navList = $(".nav__list");
  function labelMenu() {
    var open = navBtn.getAttribute("aria-expanded") === "true";
    navBtn.setAttribute("aria-label", t(open ? "ui.menuClose" : "ui.menuOpen"));
  }
  function toggleMenu(open) {
    navBtn.setAttribute("aria-expanded", open);
    navList.classList.toggle("is-open", open);
    document.body.style.overflow = open ? "hidden" : "";
    labelMenu();
  }
  navBtn.addEventListener("click", function () {
    toggleLang(false);
    toggleMenu(navBtn.getAttribute("aria-expanded") !== "true");
  });
  navList.addEventListener("click", function (e) { if (e.target.closest("a")) toggleMenu(false); });
  window.matchMedia("(min-width:1220px)").addEventListener("change", function () { toggleMenu(false); });

  /* ---------- Taalkeuze ---------- */
  var langBtn = $(".lang__btn"), langMenu = $(".lang__menu"), items = $$("[data-lang]");
  function toggleLang(open, focus) {
    langBtn.setAttribute("aria-expanded", open);
    langMenu.hidden = !open;
    if (focus) (open ? $("[aria-checked=true]", langMenu) || items[0] : langBtn).focus();
  }
  langBtn.addEventListener("click", function () { toggleLang(langMenu.hidden, true); });
  items.forEach(function (b) {
    b.addEventListener("click", function () { chooseLang(b.dataset.lang); toggleLang(false, true); });
  });
  langMenu.addEventListener("keydown", function (e) {
    var i = items.indexOf(document.activeElement), n = items.length;
    var to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); items[to].focus(); }
    if (e.key === "Tab") toggleLang(false);
  });
  document.addEventListener("click", function (e) { if (!e.target.closest(".lang")) toggleLang(false); });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (!langMenu.hidden) toggleLang(false, true);
    else if (navBtn.getAttribute("aria-expanded") === "true") { toggleMenu(false); navBtn.focus(); }
  });

  /* ---------- SEO: canonical en hreflang volgen vanzelf het domein ---------- */
  function link(rel, href, lang) {
    var l = document.createElement("link");
    l.rel = rel; l.href = href;
    if (lang) l.hreflang = lang;
    document.head.appendChild(l);
  }
  function seo() {
    if (!/^http/.test(location.protocol)) return;
    var base = location.origin + location.pathname, q = new URLSearchParams(location.search).get("lang");
    link("canonical", LANGS.indexOf(q) > -1 ? base + "?lang=" + q : base);
    LANGS.forEach(function (l) { link("alternate", base + "?lang=" + l, l); });
    link("alternate", base, "x-default");
  }

  /* ---------- Scroll ---------- */
  var head = $(".head");
  function stuck() { head.classList.toggle("is-stuck", window.scrollY > 8); }
  window.addEventListener("scroll", stuck, { passive: true });

  seo();
  setLang(firstLang());
  stuck();

  if ("IntersectionObserver" in window) {
    var seen = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("is-in"); seen.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -6% 0px" });
    $$(".reveal").forEach(function (el) { seen.observe(el); });

    var links = $$(".nav__list a");
    var spy = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        links.forEach(function (a) {
          if (a.hash !== "#" + e.target.id) return;
          if (e.isIntersecting) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
        });
      });
    }, { rootMargin: "-35% 0px -60% 0px" });
    $$("main [id]").forEach(function (s) { spy.observe(s); });
  } else {
    $$(".reveal").forEach(function (el) { el.classList.add("is-in"); });
  }
})();
