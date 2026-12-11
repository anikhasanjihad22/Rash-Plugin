/* Rash Plugin web UI - plain JavaScript, no build step */
(function () {
  "use strict";

  const app = document.getElementById("app");
  const modal = document.getElementById("modal");
  const sheet = document.getElementById("sheet");
  const toastEl = document.getElementById("toast");
  const PLACEHOLDER = "/assets/video_placeholder.png";

  /* ---------- helpers ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.appendChild(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  function render(...nodes) {
    app.replaceChildren(...nodes.flat().filter(Boolean));
  }
  const spinner = (t) => h("div", { class: "center" }, h("span", { class: "spin" }), t || "Loading...");
  const errBox = (msg) => h("div", { class: "err" }, String(msg));
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => toastEl.classList.add("hidden"), 2200);
  }
  async function api(path, opts) {
    const res = await fetch(path, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok) throw new Error((data && data.error) || "Request failed (" + res.status + ")");
    return data;
  }
  const P = (id, action, params) =>
    `/api/p/${encodeURIComponent(id)}/${action}` +
    (params ? "?" + new URLSearchParams(params).toString() : "");

  function parseHash() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [pathPart, query = ""] = raw.split("?");
    return { parts: pathPart.split("/").filter(Boolean), q: new URLSearchParams(query) };
  }
  function go(path, params) {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    location.hash = "#" + path + qs;
  }

  /* ---------- modal ---------- */
  let onClose = null;
  function openModal(node, closeHandler) {
    onClose = closeHandler || null;
    sheet.replaceChildren(node);
    modal.classList.remove("hidden");
  }
  function closeModal() {
    modal.classList.add("hidden");
    sheet.replaceChildren();
    if (onClose) onClose();
    onClose = null;
  }
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) closeModal();
  });

  /* ---------- state ---------- */
  let providers = [];
  const imgFix = (img) => {
    img.referrerPolicy = "no-referrer";
    img.loading = "lazy";
    img.addEventListener("error", () => {
      if (!img.dataset.failed) {
        img.dataset.failed = "1";
        img.src = PLACEHOLDER;
      }
    });
    return img;
  };

  /* ---------- home: plugin list ---------- */
  async function viewHome() {
    render(spinner("Loading plugins..."));
    try {
      providers = await api("/api/providers");
    } catch (e) {
      return render(errBox(e.message));
    }
    const cards = providers.map((p) =>
      h(
        "div",
        { class: "pcard" },
        h(
          "div",
          { class: "row" },
          imgFix(h("img", { src: p.icon || PLACEHOLDER, alt: "" })),
          h("div", {}, h("div", { class: "name" }, p.display_name), h("div", { class: "ver" }, "v" + p.version + " - " + p.type)),
        ),
        h(
          "div",
          { class: "actions" },
          h("button", { class: "btn primary small", onclick: () => go("/p/" + p.value) }, "Open"),
          p.hasSettings ? h("button", { class: "btn small", onclick: () => openSettings(p) }, "Settings") : null,
          p.installedFrom ? h("button", { class: "btn small", onclick: () => removePlugin(p) }, "Remove") : null,
        ),
      ),
    );
    render(
      h("h1", {}, "Your plugins"),
      h("p", { class: "sub" }, providers.length + " plugins installed. Open one to browse and play, or use Settings to connect your own server."),
      h("div", { class: "cards" }, cards),
      h("div", { class: "center" }, h("button", { class: "btn primary", onclick: openAddPlugin }, "+ Add plugin")),
      h("footer", {}, "Rash Plugin - plugin repo URL: " + location.origin + "/manifest.json"),
    );
  }

  /* ---------- provider browse ---------- */
  async function viewProvider(id, q) {
    render(spinner());
    if (!providers.length) providers = await api("/api/providers").catch(() => []);
    const prov = providers.find((p) => p.value === id);
    if (!prov) return render(errBox("Plugin not found: " + id));

    let cat;
    try {
      cat = await api(P(id, "catalog"));
    } catch (e) {
      return render(errBox(e.message));
    }
    const filters = [...(cat.catalog || []), ...(cat.genres || [])];
    const search = q.get("q") || "";
    let filter = q.get("f") || (filters[0] && filters[0].filter) || "";
    let page = 1;
    let done = false;
    let busy = false;

    const grid = h("div", { class: "grid" });
    const status = h("div", {});
    const moreBtn = h("button", { class: "btn", onclick: () => load(false) }, "Load more");
    const moreWrap = h("div", { class: "center" }, moreBtn);

    const chips = h(
      "div",
      { class: "chips" },
      filters.map((f) =>
        h(
          "button",
          {
            class: "chip" + (!search && f.filter === filter ? " on" : ""),
            onclick: () => go("/p/" + id, { f: f.filter }),
          },
          f.title,
        ),
      ),
    );
    const input = h("input", { type: "text", placeholder: "Search in " + prov.display_name, value: search });
    const form = h(
      "form",
      {
        class: "search",
        onsubmit: (e) => {
          e.preventDefault();
          const v = input.value.trim();
          go("/p/" + id, v ? { q: v } : {});
        },
      },
      input,
      h("button", { class: "btn primary", type: "submit" }, "Search"),
    );

    render(
      h(
        "div",
        { class: "bar" },
        h("button", { class: "btn small", onclick: () => go("/") }, "< Back"),
        h("h1", { style: "margin:0" }, prov.display_name),
        prov.hasSettings ? h("button", { class: "btn small", onclick: () => openSettings(prov) }, "Settings") : null,
      ),
      form,
      filters.length ? chips : null,
      status,
      grid,
      moreWrap,
    );

    async function load(first) {
      if (busy || done) return;
      busy = true;
      moreBtn.disabled = true;
      status.replaceChildren(first ? spinner() : "");
      try {
        const params = search ? { q: search, page } : { filter, page };
        const posts = await api(P(id, "posts", params));
        status.replaceChildren();
        if (!posts.length) {
          done = true;
          if (first) status.replaceChildren(h("div", { class: "center" }, "Nothing found."));
        }
        for (const post of posts) grid.appendChild(postCard(id, post, prov));
        page += 1;
        if (!posts.length || posts.length < 5) done = true; // short page = last page
      } catch (e) {
        status.replaceChildren(errBox(e.message));
        done = true;
      }
      busy = false;
      moreBtn.disabled = false;
      moreWrap.style.display = done ? "none" : "";
    }
    load(true);
  }

  function postCard(id, post, prov) {
    return h(
      "div",
      {
        class: "post",
        onclick: () => {
          if (post.link === "CONFIGURE_SETTINGS") return openSettings(prov);
          go("/p/" + id + "/m", { link: post.link });
        },
      },
      h(
        "div",
        { class: "img" },
        imgFix(h("img", { src: post.image || PLACEHOLDER, alt: "" })),
        post.tag ? h("span", { class: "tag" }, post.tag) : null,
      ),
      h("div", { class: "t" }, post.title),
    );
  }

  /* ---------- details ---------- */
  async function viewMeta(id, q) {
    const link = q.get("link");
    render(spinner());
    if (!providers.length) providers = await api("/api/providers").catch(() => []);
    const prov = providers.find((p) => p.value === id) || { value: id, display_name: id };
    let info;
    try {
      info = await api(P(id, "meta", { link }));
    } catch (e) {
      return render(h("button", { class: "btn small", onclick: () => history.back() }, "< Back"), errBox(e.message));
    }

    const links = (info.linkList || []).map((l) => linkBlock(id, info, l));
    render(
      h("div", { class: "bar" }, h("button", { class: "btn small", onclick: () => history.back() }, "< Back")),
      h(
        "div",
        { class: "detail" },
        imgFix(h("img", { class: "poster", src: info.image || info.poster || PLACEHOLDER, alt: "" })),
        h(
          "div",
          {},
          h("h1", {}, info.title || "Untitled"),
          h(
            "div",
            { class: "tags" },
            info.type ? h("span", {}, info.type) : null,
            info.rating ? h("span", {}, "Rating " + info.rating) : null,
            (info.tags || []).map((t) => h("span", {}, t)),
          ),
          h("p", { class: "syn" }, info.synopsis || ""),
          info.cast && info.cast.length ? h("p", { class: "note" }, "Cast: " + info.cast.join(", ")) : null,
          links.length ? links : h("div", { class: "note" }, "No playable links for this item."),
        ),
      ),
    );
  }

  function linkBlock(id, info, l) {
    const box = h("div", { class: "block" });
    box.appendChild(h("h3", {}, l.title + (l.quality ? " - " + l.quality : "")));
    const btns = h("div", { class: "row-btns" });
    for (const d of l.directLinks || []) {
      btns.appendChild(
        h(
          "button",
          { class: "btn primary small", onclick: () => openPlayer(id, d.link, d.type || info.type || "movie", (info.title || "") + " - " + d.title) },
          "Play " + d.title,
        ),
      );
    }
    if (btns.children.length) box.appendChild(btns);

    if (l.episodesLink) {
      const list = h("div", { class: "eps" });
      const btn = h(
        "button",
        {
          class: "btn small",
          onclick: async () => {
            btn.disabled = true;
            list.replaceChildren(spinner("Loading episodes..."));
            try {
              const eps = await api(P(id, "episodes", { url: l.episodesLink }));
              list.replaceChildren();
              if (!eps.length) list.appendChild(h("div", { class: "note" }, "No episodes found."));
              for (const ep of eps) {
                list.appendChild(
                  h(
                    "div",
                    { class: "ep" },
                    h("span", {}, ep.title),
                    h("button", { class: "btn primary small", onclick: () => openPlayer(id, ep.link, "series", (info.title || "") + " - " + ep.title) }, "Play"),
                  ),
                );
              }
              btn.style.display = "none";
            } catch (e) {
              list.replaceChildren(errBox(e.message));
              btn.disabled = false;
            }
          },
        },
        "Show episodes",
      );
      box.appendChild(btn);
      box.appendChild(list);
    }
    return box;
  }

  /* ---------- player ---------- */
  let hls = null;
  function destroyPlayer() {
    if (hls) {
      hls.destroy();
      hls = null;
    }
  }
  function proxied(url, headers) {
    let u = "/proxy?url=" + encodeURIComponent(url);
    if (headers && Object.keys(headers).length) {
      const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(headers))))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      u += "&h=" + b64;
    }
    return u;
  }
  async function openPlayer(id, link, type, title) {
    const video = h("video", { controls: true, autoplay: true, playsinline: true });
    const serverBox = h("div", { class: "servers" });
    const msg = h("div", {});
    const tools = h("div", { class: "row-btns" });
    const node = h(
      "div",
      {},
      h("div", { class: "head" }, h("h3", {}, title), h("button", { class: "btn small", onclick: closeModal }, "Close")),
      video,
      msg,
      serverBox,
      tools,
    );
    openModal(node, () => {
      destroyPlayer();
      video.pause();
      video.removeAttribute("src");
      video.load();
    });
    msg.replaceChildren(spinner("Finding servers..."));

    let streams;
    try {
      streams = await api(P(id, "stream", { link, type }));
    } catch (e) {
      return msg.replaceChildren(errBox(e.message));
    }
    if (!streams.length) {
      return msg.replaceChildren(errBox("No servers returned. If this is your own server, check the plugin Settings."));
    }
    msg.replaceChildren();

    const buttons = [];
    streams.forEach((s, i) => {
      const b = h(
        "button",
        { class: "srv", onclick: () => play(i) },
        s.server || "Server " + (i + 1),
        h("small", {}, [s.quality, s.type].filter(Boolean).join(" - ")),
      );
      buttons.push(b);
      serverBox.appendChild(b);
    });

    function play(i) {
      const s = streams[i];
      buttons.forEach((b, j) => b.classList.toggle("on", i === j));
      msg.replaceChildren();
      tools.replaceChildren(
        h("button", { class: "btn small", onclick: () => navigator.clipboard.writeText(s.link).then(() => toast("Link copied")) }, "Copy link"),
        h("a", { class: "btn small", href: s.link, target: "_blank", rel: "noopener noreferrer" }, "Open original"),
        i + 1 < streams.length ? h("button", { class: "btn small", onclick: () => play(i + 1) }, "Try next server") : null,
      );
      destroyPlayer();
      video.querySelectorAll("track").forEach((t) => t.remove());

      const url = proxied(s.link, s.headers);
      const isHls = /m3u8/i.test(s.type || "") || /\.m3u8(\?|$)/i.test(s.link);
      let failed = false;
      const fail = () => {
        if (failed) return;
        failed = true;
        msg.replaceChildren(
          errBox("This browser cannot play this server (" + (s.type || "unknown format") + "). Try the next server, or copy the link into VLC."),
        );
      };
      video.onerror = fail;

      if (isHls && window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls();
        hls.on(window.Hls.Events.ERROR, (_, d) => d.fatal && fail());
        hls.loadSource(url);
        hls.attachMedia(video);
      } else {
        video.src = url;
      }
      for (const t of s.subtitles || []) {
        if (t.type === "text/vtt") {
          video.appendChild(h("track", { kind: "subtitles", label: t.title || t.language, srclang: t.language || "en", src: proxied(t.uri, s.headers) }));
        }
      }
      video.play().catch(() => {});
    }
    play(0);
  }

  /* ---------- settings ---------- */
  async function openSettings(prov) {
    openModal(h("div", {}, h("div", { class: "head" }, h("h3", {}, prov.display_name + " settings")), spinner()));
    let data;
    try {
      data = await api(P(prov.value, "settings"));
    } catch (e) {
      return openModal(h("div", {}, h("div", { class: "head" }, h("h3", {}, "Settings"), h("button", { class: "btn small", onclick: closeModal }, "Close")), errBox(e.message)));
    }
    const inputs = {};
    const fields = data.schema.map((f) => {
      const v = data.values[f.key];
      let input;
      if (f.type === "toggle") {
        input = h("input", { type: "checkbox" });
        input.checked = !!v;
      } else if (f.type === "select") {
        input = h("select", {}, f.options.map((o) => h("option", { value: o.value }, o.label)));
        input.value = v !== undefined ? v : "";
      } else if (f.type === "multiselect") {
        input = h("select", { multiple: true, size: Math.min(6, f.options.length) }, f.options.map((o) => h("option", { value: o.value }, o.label)));
        const cur = Array.isArray(v) ? v : [];
        [...input.options].forEach((o) => (o.selected = cur.includes(o.value)));
      } else if (f.type === "number") {
        input = h("input", { type: "number", min: f.min, max: f.max, value: v === undefined ? "" : v });
      } else {
        input = h("input", { type: "text", placeholder: f.placeholder || "", value: v || "", autocomplete: "off" });
      }
      inputs[f.key] = { input, f };
      return h("div", { class: "field" }, h("label", {}, f.label), input, f.description ? h("div", { class: "d" }, f.description) : null);
    });
    if (!fields.length) fields.push(h("div", { class: "note" }, "This plugin has no settings."));

    const out = h("div", {});
    const save = h(
      "button",
      {
        class: "btn primary",
        onclick: async () => {
          const body = {};
          for (const [k, { input, f }] of Object.entries(inputs)) {
            if (f.type === "toggle") body[k] = input.checked;
            else if (f.type === "multiselect") body[k] = [...input.selectedOptions].map((o) => o.value);
            else body[k] = input.value;
          }
          save.disabled = true;
          try {
            await api(P(prov.value, "settings"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            closeModal();
            toast("Settings saved");
            route();
          } catch (e) {
            out.replaceChildren(errBox(e.message));
            save.disabled = false;
          }
        },
      },
      "Save",
    );
    openModal(
      h(
        "div",
        {},
        h("div", { class: "head" }, h("h3", {}, prov.display_name + " settings"), h("button", { class: "btn small", onclick: closeModal }, "Close")),
        fields,
        out,
        save,
        h("p", { class: "note" }, "Saved only on this computer (data/settings.json)."),
      ),
    );
  }


  /* ---------- add / remove plugins ---------- */
  const post = (path, body) =>
    api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  function openAddPlugin() {
    const input = h("input", {
      type: "text",
      placeholder: "GitHub username, repo URL or manifest.json URL",
      autocomplete: "off",
    });
    const out = h("div", {});
    const find = h("button", { class: "btn primary", type: "submit" }, "Find plugins");
    const form = h(
      "form",
      {
        class: "search",
        onsubmit: async (e) => {
          e.preventDefault();
          const url = input.value.trim();
          if (!url) return;
          find.disabled = true;
          out.replaceChildren(spinner("Looking for plugins..."));
          try {
            const data = await post("/api/repo/preview", { url });
            showFound(url, data);
          } catch (err) {
            out.replaceChildren(errBox(err.message));
          }
          find.disabled = false;
        },
      },
      input,
      find,
    );

    function showFound(url, data) {
      const rows = [];
      const boxes = [];
      for (const p of data.plugins) {
        const cb = h("input", { type: "checkbox" });
        cb.disabled = p.installed || p.disabled;
        cb.checked = !cb.disabled;
        boxes.push([p.value, cb]);
        rows.push(
          h(
            "label",
            { class: "ep", style: "cursor:pointer" },
            h(
              "span",
              { style: "display:flex;align-items:center;gap:10px" },
              cb,
              p.icon ? imgFix(h("img", { src: p.icon, alt: "", width: 28, height: 28, style: "border-radius:7px" })) : null,
              h("span", {}, p.display_name + (p.version ? " v" + p.version : "")),
            ),
            h("span", { class: "note", style: "margin:0" }, p.installed ? "Already installed" : p.disabled ? "Disabled" : ""),
          ),
        );
      }
      const install = h(
        "button",
        {
          class: "btn primary",
          onclick: async () => {
            const values = boxes.filter(([, cb]) => cb.checked).map(([v]) => v);
            if (!values.length) return toast("Select at least one plugin");
            install.disabled = true;
            out.replaceChildren(spinner("Installing..."));
            try {
              const r = await post("/api/repo/install", { url, values });
              out.replaceChildren(
                ...r.results.map((x) => h("div", { class: x.ok ? "note" : "err" }, (x.ok ? "OK - " : "Failed - ") + x.value + ": " + x.message)),
                h("div", { class: "row-btns" }, h("button", { class: "btn primary", onclick: () => { closeModal(); providers = []; route(); } }, "Done")),
              );
            } catch (err) {
              out.replaceChildren(errBox(err.message));
            }
          },
        },
        "Install selected",
      );
      out.replaceChildren(
        h("p", { class: "note" }, data.plugins.length + " plugin(s) found:"),
        h("div", { class: "eps" }, rows),
        h("div", { class: "row-btns", style: "margin-top:12px" }, install),
      );
    }

    openModal(
      h(
        "div",
        {},
        h("div", { class: "head" }, h("h3", {}, "Add plugins"), h("button", { class: "btn small", onclick: closeModal }, "Close")),
        h("p", { class: "note" }, "Paste a plugin repo. A GitHub username alone means username/vega-providers."),
        form,
        h(
          "div",
          { class: "err", style: "background:rgba(255,190,60,.08);border-color:rgba(255,190,60,.4);color:#ffd27a" },
          "Plugins are code that runs on this computer. Only add repos you trust.",
        ),
        out,
      ),
    );
    input.focus();
  }

  async function removePlugin(p) {
    if (!confirm("Remove " + p.display_name + "?")) return;
    try {
      await post("/api/repo/remove", { value: p.value });
      toast("Removed " + p.display_name);
      providers = [];
      route();
    } catch (e) {
      toast(e.message);
    }
  }
  document.getElementById("addBtn").addEventListener("click", openAddPlugin);

  /* ---------- router ---------- */
  function route() {
    const { parts, q } = parseHash();
    if (!modal.classList.contains("hidden")) closeModal();
    window.scrollTo(0, 0);
    if (parts[0] === "p" && parts[1] && parts[2] === "m") return viewMeta(parts[1], q);
    if (parts[0] === "p" && parts[1]) return viewProvider(parts[1], q);
    return viewHome();
  }
  window.addEventListener("hashchange", route);
  route();
})();
