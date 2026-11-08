window.__ModuleLoader__.load({
  id: "stone-memory-dsh-command-rebuild",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const labels = {
      stmem_memory_bind: "绑定当前会话",
      stmem_memory_status: "查看记忆状态",
      stmem_memory_search: "搜索记忆",
      memory_keyword_search: "深搜：关键词检索",
      memory_archive_context: "深搜：原文回溯",
      stmem_memory_rebuild: "MCP 应用重建（DSH 请用 /rebuild）",
      stmem_memory_rebuild_preview: "MCP 重建预览（DSH 请用 /rebuild）",
      stmem_memory_mine: "手动挖掘",
      stmem_memory_deep_search: "外部深搜（DSH 使用原生子 Agent）",
      stmem_memory_audit_list: "审计列表",
      stmem_memory_audit_mark: "审计标记",
      stmem_memory_audit_query: "审计查询",
      stmem_memory_triggers_check: "检查触发条件",
    };
    function StoneTools() {
      const [state, setState] = React.useState({ tools: [], allowedTools: [], loading: true, error: "" });
      const [saving, setSaving] = React.useState(false);
      React.useEffect(() => {
        let active = true;
        fetch("/api/stone-tools", { credentials: "same-origin" })
          .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
          .then(value => { if (active) setState({ ...value, loading: false, error: "" }); })
          .catch(error => { if (active) setState(current => ({ ...current, loading: false, error: String(error) })); });
        return () => { active = false; };
      }, []);
      const change = async (name, enabled) => {
        if (saving) return;
        const selected = enabled ? [...state.allowedTools, name] : state.allowedTools.filter(tool => tool !== name);
        setSaving(true);
        try {
          const response = await fetch("/api/stone-tools", {
            method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
            body: JSON.stringify({ allowedTools: selected }),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          setState({ ...await response.json(), loading: false, error: "" });
        } catch (error) { setState(current => ({ ...current, error: String(error) })); }
        finally { setSaving(false); }
      };
      return h("section", { style: { padding: 24, overflowY: "auto" } },
        h("h2", null, "Stone Memory 工具"),
        h("p", null, "选择 DSH Web 中可用的 Stone Core MCP 工具。笔记和做梦仍按当前记忆体的模块开关显示。"),
        state.loading ? h("p", null, "正在读取工具…") : null,
        state.error ? h("p", { role: "alert" }, state.error) : null,
        ...state.tools.map(name => h("label", {
          key: name, style: { display: "flex", alignItems: "center", gap: 8, padding: "6px 0" },
        }, h("input", {
          type: "checkbox", checked: state.allowedTools.includes(name), disabled: saving,
          onChange: event => change(name, event.target.checked),
        }), h("span", null, labels[name] || name, h("small", { style: { display: "block", opacity: 0.65 } }, name)))));
    }
    return {
      inject: ["slots"],
      apply(ctx) {
        ctx.slots.inject("settings.section", () => ctx.slots.register({
          name: "settings.section", id: "stone-memory-tools", order: 30,
          label: () => "Stone Memory",
        }, StoneTools));
      },
    };
  },
});
