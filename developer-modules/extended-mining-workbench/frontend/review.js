"use strict";

// The existing review API owns validation, provenance, backups and publication.
// This controller only holds a disposable selection and sends explicit references.
(function (root) {
  function create({ request, memoryId, currentProfile, rules, instruction, chunkKb, refresh, openCandidate }) {
    const $ = selector => document.querySelector(selector);
    const html = value => String(value ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
    }[c]));
    const state = { candidates: [], date: "", picks: new Map(), models: [], busy: false, disposed: false };
    const post = (path, body) => request(path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, threadId: memoryId }),
    });
    const message = text => { $("#review-message").textContent = text; };
    const key = (candidate, kind, index) => `${candidate.id}:${kind}:${index}`;
    const sources = () => state.candidates.filter(c => c.date === state.date && c.status === "review_pending"
      && !["hybrid", "fusion"].includes(c.profile?.id));

    function controls() {
      const count = state.picks.size;
      $("#review-selection-status").textContent = `已选 ${count} 条；同一天的不同模型候选可以混选，原候选保持不变。`;
      for (const id of ["save-review-mix", "fuse-review-mix"]) $("#" + id).disabled = state.busy || !count;
      $("#generate-review-models").disabled = state.busy || !state.date || !state.models.length;
      $("#review-date").disabled = state.busy;
      $("#add-review-model").disabled = state.busy;
      $("#clear-review-selection").disabled = state.busy || !count;
      $("#review-comparison").querySelectorAll("input,textarea").forEach(node => { node.disabled = state.busy; });
      $("#review-models").querySelectorAll("button").forEach(node => { node.disabled = state.busy; });
    }

    function render() {
      const candidates = sources();
      $("#review-comparison").innerHTML = candidates.length ? candidates.map(candidate => `<article class="review-column">
        <h3>${html(candidate.modelLabel || candidate.profile?.label || candidate.profile?.model || "候选")}</h3>
        ${["feelings", "features"].map(kind => `<h4>${kind === "feelings" ? "事件摘要" : "长期特征"}</h4>${(candidate[kind] || []).map((row, index) => {
          const id = key(candidate, kind, index), picked = state.picks.get(id);
          return `<div class="review-row"><label class="review-pick"><input type="checkbox" data-pick="${html(id)}" ${picked ? "checked" : ""}><span>选用第 ${index + 1} 条 · 重要度 ${html(row.importance)}</span></label>
            <label><span class="help">${html(row.eventTime || row.category || "正文")}</span><textarea data-content="${html(id)}" aria-label="${html(candidate.modelLabel || "候选")} ${kind} 第 ${index + 1} 条">${html(picked?.content ?? row.content)}</textarea></label></div>`;
        }).join("") || '<p class="help">没有条目</p>'}`).join("")}</article>`).join("") : '<p class="empty">这一天没有可混选的原始候选。可先运行批量挖掘，或在上方加入模型生成候选。</p>';
      const records = new Map(candidates.flatMap(c => ["feelings", "features"].flatMap(kind => (c[kind] || []).map((row, index) => [key(c, kind, index), { candidateId: c.id, kind, index, content: row.content, fingerprint: c.archiveFingerprint }]))));
      $("#review-comparison").querySelectorAll("[data-pick]").forEach(input => {
        input.onchange = () => {
          const id = input.dataset.pick, record = records.get(id);
          if (input.checked) {
            const textarea = [...$("#review-comparison").querySelectorAll("[data-content]")].find(node => node.dataset.content === id);
            state.picks.set(id, { ...record, content: textarea.value });
          } else state.picks.delete(id);
          message("");
          controls();
        };
      });
      $("#review-comparison").querySelectorAll("[data-content]").forEach(textarea => {
        textarea.oninput = () => {
          const id = textarea.dataset.content;
          // Editing a row selects it, so an edit cannot silently be left out.
          state.picks.set(id, { ...records.get(id), content: textarea.value });
          const checkbox = [...$("#review-comparison").querySelectorAll("[data-pick]")].find(node => node.dataset.pick === id);
          checkbox.checked = true;
          controls();
        };
      });
      controls();
    }

    function update(candidates, selectedDates, dates) {
      state.candidates = candidates;
      const available = [...new Set(selectedDates.length ? selectedDates : [...candidates.map(c => c.date), ...dates.map(d => d.date)])].sort().reverse();
      if (!available.includes(state.date)) {
        state.date = available[0] || "";
        state.picks.clear();
      }
      $("#review-date").innerHTML = available.map(date => `<option value="${html(date)}">${html(date)}</option>`).join("");
      $("#review-date").value = state.date;
      const current = new Map(sources().flatMap(c => ["feelings", "features"].flatMap(kind => (c[kind] || []).map((row, index) => [key(c, kind, index), c]))));
      let removed = false;
      for (const [id, picked] of state.picks) {
        if (!current.has(id) || current.get(id).archiveFingerprint !== picked.fingerprint) {
          state.picks.delete(id);
          removed = true;
        }
      }
      if (removed) message("候选已处理或来源发生变化，对应勾选已清除，请重新核对。");
      render();
    }

    function renderModels() {
      $("#review-models").innerHTML = state.models.map((profile, index) => `<li><span>${html(profile.label || profile.model)}</span><button type="button" class="quiet-action" data-remove-model="${index}" aria-label="移除 ${html(profile.label || profile.model)}">移除</button></li>`).join("");
      $("#review-models").querySelectorAll("[data-remove-model]").forEach(button => {
        button.onclick = () => { state.models.splice(Number(button.dataset.removeModel), 1); renderModels(); };
      });
      controls();
    }

    async function waitFor(path, field) {
      // A reload never discards a completed server-side candidate or batch.
      const deadline = Date.now() + 30 * 60 * 1000;
      while (!state.disposed && Date.now() < deadline) {
        const value = (await request(path))[field];
        if (!value) throw new Error("任务状态不可用，请刷新候选列表。");
        if (!["queued", "running"].includes(value.status)) {
          if (value.status !== "completed" && value.status !== "completed_empty") throw new Error(value.error || "任务失败，请查看批量任务状态。");
          return value;
        }
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      throw new Error("等待已结束；后台任务可能仍在运行，请刷新候选列表查看结果。");
    }

    async function run(action) {
      if (state.busy) return;
      state.busy = true;
      controls();
      message("");
      try { await action(); }
      catch (error) { if (!state.disposed) message(error.message); }
      finally { state.busy = false; if (!state.disposed) controls(); }
    }

    async function generate() {
      if (!state.date || !state.models.length) throw new Error("请选择日期并加入模型。");
      const date = state.date, profiles = state.models.map(p => ({ ...p }));
      const payload = { dates: [date], groupDays: 2, parallel: 1, chunkKb: chunkKb() === "auto" ? "auto" : Number(chunkKb()), rules: rules(), additionalInstruction: instruction() };
      // Limit simultaneous upstream calls; a failed model doesn't erase successes.
      const outcomes = [];
      for (const profile of profiles) {
        $("#review-generation-status").textContent = `正在生成 ${profile.label || profile.model}（${outcomes.length + 1}/${profiles.length}）……`;
        try {
          const result = await post("/review-lab/api/batches", { ...payload, profile });
          const batch = await waitFor(`/review-lab/api/batches/${encodeURIComponent(result.batch.id)}?threadId=${encodeURIComponent(memoryId)}`, "batch");
          if (batch.tasks?.some(task => task.status === "failed")) throw new Error("部分任务失败");
          outcomes.push({ ok: true });
        } catch (error) { outcomes.push({ ok: false, label: profile.label || profile.model, error: error.message }); }
        if (state.disposed) return;
        await refresh();
      }
      const failed = outcomes.filter(row => !row.ok);
      $("#review-generation-status").textContent = `${outcomes.length - failed.length}/${profiles.length} 个模型完成。${failed.map(row => `${row.label}：${row.error}`).join("；")}`;
    }

    async function saveMix(fuse) {
      if (!state.picks.size) throw new Error("请先勾选要保留的条目。");
      const profile = fuse ? currentProfile() : null;
      if (fuse && !profile) throw new Error("请先在上方配置用于融合的模型；混选内容仍然保留。");
      const selection = { feelings: [], features: [] };
      const fingerprints = new Set();
      for (const picked of state.picks.values()) {
        if (!picked.content.trim()) throw new Error("已选条目的正文不能为空。");
        fingerprints.add(picked.fingerprint);
        selection[picked.kind].push({ candidateId: picked.candidateId, index: picked.index, content: picked.content });
      }
      if (fingerprints.size !== 1) throw new Error("候选来自不同版本的原文，请重新生成同一天的候选后再混选。");
      let candidate = (await post("/review-lab/api/hybrid", { date: state.date, selection, enforceCountLimit: rules().countLimit === true })).candidate;
      // Keep the saved hybrid visible even if fusion fails or the page is closed.
      await refresh();
      openCandidate(candidate.id);
      if (fuse) {
        message("混选候选已保存，正在融合同一事件……");
        const result = await post("/review-lab/api/fusion", { sourceCandidateId: candidate.id, profile });
        const job = await waitFor(`/review-lab/api/preview-jobs/${encodeURIComponent(result.job.id)}`, "job");
        candidate = job.candidate;
        if (!candidate?.id) throw new Error("融合任务完成，请刷新候选列表查看结果。");
        await refresh();
        openCandidate(candidate.id);
      }
      message("新候选已生成，请在下方检查；点击“正式采用”后才会替换当天记忆。");
    }

    function mount() {
      $("#review-date").onchange = () => { state.date = $("#review-date").value; state.picks.clear(); message(""); render(); };
      $("#clear-review-selection").onclick = () => { state.picks.clear(); render(); };
      $("#add-review-model").onclick = () => {
        const profile = currentProfile();
        if (!profile) return message("请先在上方选择通道并填写模型。");
        if (state.models.length >= 4) return message("一次最多比较 4 个模型。");
        if (state.models.some(item => JSON.stringify(item) === JSON.stringify(profile))) return message("这个模型配置已经加入。");
        state.models.push({ ...profile });
        message("");
        renderModels();
      };
      $("#generate-review-models").onclick = () => run(generate);
      $("#save-review-mix").onclick = () => run(() => saveMix(false));
      $("#fuse-review-mix").onclick = () => run(() => saveMix(true));
      window.addEventListener("pagehide", () => { state.disposed = true; }, { once: true });
      controls();
    }
    return { mount, update };
  }
  root.StoneReviewWorkspace = { create };
})(window);
