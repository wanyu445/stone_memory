(() => {
  "use strict";
  const moduleApi = window.StoneDeveloperModule;
  const root = document.querySelector("#app");
  const memoryId = moduleApi?.memoryId || "";
  const state = { data: null, busy: false, providerId: "", editingProviderId: "", catalog: [], notice: "", error: "" };
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/gu, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const commandUrl = action => `../../api/developer-modules/gateway-chat-models/commands/${action}?thread=${encodeURIComponent(memoryId)}`;

  async function command(action, body = null) {
    return moduleApi.api(commandUrl(action), body === null ? {} : {
      method: "POST", body: JSON.stringify(body),
    });
  }

  function selectedProvider() {
    return state.data?.providers.find(row => row.id === state.providerId) || null;
  }

  function render() {
    if (!state.data) return;
    const data = state.data;
    const active = data.models.find(row => row.id === data.selectedModelId);
    const activeProvider = data.providers.find(row => row.id === active?.providerId);
    if (!data.providers.some(row => row.id === state.providerId)) state.providerId = data.providers[0]?.id || "";
    const provider = selectedProvider();
    const editing = data.providers.find(row => row.id === state.editingProviderId);
    root.innerHTML = `<div class="manager">
      ${state.error ? `<div class="message error" role="alert">${escapeHtml(state.error)}</div>` : ""}
      ${state.notice ? `<div class="message success" role="status">${escapeHtml(state.notice)}</div>` : ""}
      <section class="panel active-panel"><div><p class="eyebrow">当前聊天模型</p><h2>${active ? escapeHtml(active.label) : "尚未选择"}</h2>
        <p>${active ? `${escapeHtml(activeProvider?.label || "供应商") } · ${escapeHtml(active.code)}` : "先保存供应商和模型，再选为默认。"}</p>
        ${active ? '<button class="quiet" type="button" id="clear-selection">停用网关模型</button>' : ""}</div>
        <span class="status-pill">${active ? "已选默认" : "待配置"}</span></section>
      <section class="panel"><div class="panel-head"><div><p class="eyebrow">第一步</p><h2>供应商</h2><p>地址和密钥只保存在服务端，页面不会回显密钥。</p></div>
        <button class="secondary" type="button" id="add-provider">添加供应商</button></div>
        ${data.providers.length ? `<div class="provider-list">${data.providers.map(row => `<button type="button" class="provider-tab ${row.id === state.providerId ? "chosen" : ""}" data-provider="${escapeHtml(row.id)}"><strong>${escapeHtml(row.label)}</strong><small>${escapeHtml(row.baseUrl)}</small></button>`).join("")}</div>` : '<p class="empty">还没有供应商。添加后就能拉取模型列表。</p>'}
        ${editing || state.editingProviderId === "new" ? `<form id="provider-form" class="editor"><h3>${editing ? "编辑供应商" : "添加供应商"}</h3>
          <label>名称<input name="label" maxlength="100" required value="${escapeHtml(editing?.label || "")}" placeholder="例如：我的 API"></label>
          <label>Base URL<input name="baseUrl" type="url" required value="${escapeHtml(editing?.baseUrl || "")}" placeholder="https://example.com/v1"></label>
          <label>API Key<input name="apiKey" type="password" autocomplete="new-password" ${editing ? "" : "required"} placeholder="${editing ? "已保存；留空保持原密钥" : "填写供应商的密钥"}"></label>
          <div class="actions"><button class="primary" type="submit">保存供应商</button><button class="quiet" type="button" id="cancel-provider">取消</button></div></form>` : ""}
        ${provider ? `<div class="provider-actions"><button class="quiet" type="button" id="edit-provider">编辑 ${escapeHtml(provider.label)}</button><button class="danger" type="button" id="delete-provider">删除供应商</button></div>` : ""}
      </section>
      <section class="panel"><div class="panel-head"><div><p class="eyebrow">第二步</p><h2>保存模型</h2><p>可以从供应商拉取，也可以手动填写模型 ID。</p></div>
        <button class="secondary" type="button" id="fetch-models" ${provider ? "" : "disabled"}>拉取模型</button></div>
        ${state.catalog.length ? `<label class="catalog-label">供应商返回的模型<select id="catalog"><option value="">选择一个模型</option>${state.catalog.map(code => `<option value="${escapeHtml(code)}">${escapeHtml(code)}</option>`).join("")}</select></label>` : ""}
        <form id="model-form" class="editor horizontal"><label>模型 ID<input name="code" maxlength="200" required placeholder="例如：model-name" ${provider ? "" : "disabled"}></label>
          <label>显示名称（可选）<input name="label" maxlength="100" placeholder="留空显示模型 ID" ${provider ? "" : "disabled"}></label>
          <button class="primary" type="submit" ${provider ? "" : "disabled"}>保存模型</button></form>
      </section>
      <section class="panel"><div class="panel-head"><div><p class="eyebrow">第三步</p><h2>切换与测试</h2><p>测试只发一条合成短句，不读取你的记忆。</p></div></div>
        ${data.models.length ? `<div class="model-list">${data.models.map(model => {
          const owner = data.providers.find(row => row.id === model.providerId);
          return `<article class="model-row"><div><strong>${escapeHtml(model.label)}</strong><small>${escapeHtml(owner?.label || "供应商") } · ${escapeHtml(model.code)}</small></div>
            <div class="row-actions"><button class="quiet" type="button" data-test="${escapeHtml(model.id)}">测试连接</button>
            ${model.id === data.selectedModelId ? '<span class="current">当前默认</span>' : `<button class="secondary" type="button" data-select="${escapeHtml(model.id)}">设为默认</button><button class="danger" type="button" data-delete-model="${escapeHtml(model.id)}">删除</button>`}</div></article>`;
        }).join("")}</div>` : '<p class="empty">还没有保存的模型。</p>'}
      </section>
    </div>`;
    wire();
  }

  function notify(message, error = false) {
    state.notice = error ? "" : message;
    state.error = error ? message : "";
    render();
    root.querySelector(error ? ".message.error" : ".message.success")?.scrollIntoView({ block: "nearest" });
  }

  async function run(action, body, success) {
    if (state.busy) return;
    state.busy = true;
    const buttons = [...root.querySelectorAll("button")];
    const previousDisabled = buttons.map(button => button.disabled);
    buttons.forEach(button => { button.disabled = true; });
    try {
      const result = await command(action, body);
      if (result && Array.isArray(result.providers)) state.data = result;
      state.error = "";
      state.notice = success || "已完成";
      render();
      root.querySelector(".message.success")?.scrollIntoView({ block: "nearest" });
      return result;
    } catch (error) {
      state.notice = "";
      state.error = error.message || "操作失败";
      root.querySelector(".message.error, .message.success")?.remove();
      const alert = document.createElement("div");
      alert.className = "message error";
      alert.setAttribute("role", "alert");
      alert.textContent = state.error;
      root.querySelector(".manager")?.prepend(alert);
      buttons.forEach((button, index) => { button.disabled = previousDisabled[index]; });
      alert.scrollIntoView({ block: "nearest" });
      return null;
    } finally { state.busy = false; }
  }

  function askDelete(title, description, onConfirm, confirmLabel = "确认删除") {
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.innerHTML = `<div class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title"><h2 id="confirm-title"></h2><p></p><div class="actions"><button class="quiet" type="button" id="cancel-delete">取消</button><button class="danger" type="button" id="confirm-delete">确认删除</button></div></div>`;
    overlay.querySelector("h2").textContent = title;
    overlay.querySelector("p").textContent = description;
    overlay.querySelector("#confirm-delete").textContent = confirmLabel;
    root.append(overlay);
    overlay.querySelector("#cancel-delete").onclick = () => overlay.remove();
    overlay.querySelector("#confirm-delete").onclick = async () => { overlay.remove(); await onConfirm(); };
    overlay.addEventListener("click", event => { if (event.target === overlay) overlay.remove(); });
    overlay.querySelector("#cancel-delete").focus();
  }

  function wire() {
    root.querySelector("#clear-selection")?.addEventListener("click", () =>
      askDelete("停用网关模型？", "后续对话不再使用这里选择的模型；已保存的供应商和模型仍会保留。", () =>
        run("clear-selection", { expectedRevision: state.data.revision }, "已停用网关模型"), "确认停用"));
    root.querySelector("#add-provider").onclick = () => { state.editingProviderId = "new"; render(); root.querySelector("#provider-form input")?.focus(); };
    root.querySelectorAll("[data-provider]").forEach(button => button.onclick = () => {
      state.providerId = button.dataset.provider; state.catalog = []; state.editingProviderId = ""; render();
    });
    root.querySelector("#edit-provider")?.addEventListener("click", () => { state.editingProviderId = state.providerId; render(); root.querySelector("#provider-form input")?.focus(); });
    root.querySelector("#cancel-provider")?.addEventListener("click", () => { state.editingProviderId = ""; render(); });
    root.querySelector("#provider-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
      const id = state.editingProviderId === "new" ? undefined : state.editingProviderId;
      const result = await run("save-provider", { ...fields, id, expectedRevision: state.data.revision }, "供应商已保存");
      if (result) { state.editingProviderId = ""; state.providerId = id || result.providers.at(-1)?.id || ""; render(); }
    });
    root.querySelector("#delete-provider")?.addEventListener("click", () => {
      const provider = selectedProvider();
      const count = state.data.models.filter(model => model.providerId === provider.id).length;
      askDelete(`删除 ${provider.label}？`, `该供应商及其 ${count} 个已保存模型会一起删除。当前默认模型需要先切换。`,
        () => run("delete-provider", { providerId: provider.id, expectedRevision: state.data.revision }, "供应商已删除"));
    });
    root.querySelector("#fetch-models")?.addEventListener("click", async () => {
      const result = await run("fetch-models", { providerId: state.providerId }, "模型列表已更新");
      if (result) { state.catalog = result.models || []; notify(state.catalog.length ? `拉取到 ${state.catalog.length} 个模型` : "供应商没有返回模型列表，可以手动填写模型 ID"); }
    });
    root.querySelector("#catalog")?.addEventListener("change", event => {
      root.querySelector("#model-form [name=code]").value = event.target.value;
    });
    root.querySelector("#model-form")?.addEventListener("submit", async event => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(event.currentTarget).entries());
      await run("save-model", { ...fields, providerId: state.providerId, expectedRevision: state.data.revision }, "模型已保存");
    });
    root.querySelectorAll("[data-test]").forEach(button => button.onclick = async () => {
      const result = await run("test-model", { modelId: button.dataset.test });
      if (result?.ok) notify(`连接成功，约 ${result.elapsedMs} 毫秒`);
    });
    root.querySelectorAll("[data-select]").forEach(button => button.onclick = () =>
      run("select-model", { modelId: button.dataset.select, expectedRevision: state.data.revision }, "默认模型已保存；接入此配置的网关将在下一轮对话使用"));
    root.querySelectorAll("[data-delete-model]").forEach(button => button.onclick = () => {
      const model = state.data.models.find(row => row.id === button.dataset.deleteModel);
      askDelete(`删除 ${model.label}？`, "只删除这条模型配置，不会删除记忆或对话。", () =>
        run("delete-model", { modelId: model.id, expectedRevision: state.data.revision }, "模型已删除"));
    });
  }

  async function load() {
    if (!memoryId) { root.innerHTML = '<div class="message error">请先选择记忆体，再进入模型设置。</div>'; return; }
    try { state.data = await command("list"); render(); }
    catch (error) {
      root.innerHTML = `<div class="message error" role="alert">${escapeHtml(error.message || "加载失败")}</div><button class="secondary" id="retry-load" type="button">重试</button>`;
      root.querySelector("#retry-load").onclick = load;
    }
  }
  load();
})();
