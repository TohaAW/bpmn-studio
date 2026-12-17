/* BPMN Studio — визуально-графический конструктор BPMN 2.0 */
(function () {
  "use strict";

  const STORAGE_KEY = "bpmn.studio.v1";
  const THEME_KEY = "bpmn.studio.theme";
  const SVG_NS = "http://www.w3.org/2000/svg";

  const NODE_DEFAULTS = {
    pool: { w: 460, h: 170, name: "Пул" },
    lane: { w: 460, h: 70, name: "Дорожка" },
    start: { w: 38, h: 38, name: "Старт" },
    intermediate: { w: 38, h: 38, name: "Событие" },
    end: { w: 38, h: 38, name: "Конец" },
    task: { w: 120, h: 60, name: "Действие" },
    userTask: { w: 120, h: 60, name: "Задача пользователя" },
    serviceTask: { w: 120, h: 60, name: "Сервисная задача" },
    gatewayX: { w: 48, h: 48, name: "Шлюз" },
    gatewayAnd: { w: 48, h: 48, name: "Шлюз" },
    note: { w: 130, h: 60, name: "Аннотация" },
  };

  const NODE_TYPES = Object.keys(NODE_DEFAULTS);
  const FLOW_TYPES = ["sequence", "message", "association"];
  const FLOW_LABELS = {
    sequence: "Последовательный",
    message: "Сообщения",
    association: "Ассоциация",
  };
  const NODE_LABELS = {
    pool: "Пул", lane: "Дорожка", start: "Старт",
    intermediate: "Промежуточное", end: "Конец",
    task: "Задача", userTask: "Пользовательская задача",
    serviceTask: "Сервисная задача",
    gatewayX: "Исключительный шлюз", gatewayAnd: "Параллельный шлюз",
    note: "Аннотация",
  };

  const state = {
    nodes: [],
    flows: [],
    selected: null,        // { kind: "node" | "flow", id }
    tool: "select",
    flowStart: null,       // id узла, от которого тянется поток
    zoom: 1,
    undoStack: [],
    redoStack: [],
    dirty: false,
  };

  const el = {
    stage: document.getElementById("stage"),
    svg: document.getElementById("svg"),
    sizeHandle: document.getElementById("sizeHandle"),
    modeLabel: document.getElementById("modeLabel"),
    selectionInfo: document.getElementById("selectionInfo"),
    statusText: document.getElementById("statusText"),
    zoomLabel: document.getElementById("zoomLabel"),
    propName: document.getElementById("propName"),
    propNodeType: document.getElementById("propNodeType"),
    inspectorEmpty: document.getElementById("inspectorEmpty"),
    inspectorNode: document.getElementById("inspectorNode"),
    inspectorFlow: document.getElementById("inspectorFlow"),
    propFlowType: document.getElementById("propFlowType"),
    flowEnds: document.getElementById("flowEnds"),
    fileImport: document.getElementById("fileImport"),
  };

  // ------------------------------------------------------------------
  // Вспомогательные функции
  // ------------------------------------------------------------------
  function uid(prefix) {
    return (prefix || "n") + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function saveSnapshot() {
    state.undoStack.push({ nodes: clone(state.nodes), flows: clone(state.flows) });
    if (state.undoStack.length > 100) state.undoStack.shift();
    state.redoStack = [];
  }

  function undo() {
    if (!state.undoStack.length) return;
    state.redoStack.push({ nodes: clone(state.nodes), flows: clone(state.flows) });
    const s = state.undoStack.pop();
    state.nodes = s.nodes;
    state.flows = s.flows;
    state.selected = null;
    render();
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.undoStack.push({ nodes: clone(state.nodes), flows: clone(state.flows) });
    const s = state.redoStack.pop();
    state.nodes = s.nodes;
    state.flows = s.flows;
    state.selected = null;
    render();
  }

  function findNode(id) {
    return state.nodes.find(function (n) { return n.id === id; }) || null;
  }

  function findFlow(id) {
    return state.flows.find(function (f) { return f.id === id; }) || null;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    }
    return node;
  }

  function setStatus(text, kind) {
    el.statusText.textContent = text;
    el.statusText.className = "status-text" + (kind ? " " + kind : "");
  }

  // ------------------------------------------------------------------
  // Персистентность
  // ------------------------------------------------------------------
  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes: state.nodes, flows: state.flows }));
    } catch (e) { /* игнорируем */ }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.nodes) && Array.isArray(data.flows)) {
        state.nodes = data.nodes;
        state.flows = data.flows;
        return true;
      }
    } catch (e) { /* игнорируем */ }
    return false;
  }

  // ------------------------------------------------------------------
  // Рендер
  // ------------------------------------------------------------------
  function render() {
    el.svg.innerHTML = "";

    const g = svgEl("g", {
      transform: "translate(0,0) scale(" + state.zoom + ")",
    });
    el.svg.appendChild(g);

    // разделительная подложка под потоки
    const gFlows = svgEl("g", { class: "flows-layer" });
    state.flows.forEach(function (f) { drawFlow(gFlows, f); });
    g.appendChild(gFlows);

    const gNodes = svgEl("g", { class: "nodes-layer" });
    state.nodes.forEach(function (n) { drawNode(gNodes, n); });
    g.appendChild(gNodes);

    el.stage.dataset.tool = state.tool;
    el.modeLabel.textContent = "Инструмент: " + (state.tool === "select" ? "выбрать" :
      state.tool === "flow" ? "поток" : (NODE_LABELS[state.tool] || state.tool));
    el.zoomLabel.textContent = Math.round(state.zoom * 100) + "%";

    updateSelectionUI();
    validate();
    persist();
  }

  function shapeFor(node) {
    switch (node.type) {
      case "start":
        return svgEl("circle", { cx: node.x + node.w / 2, cy: node.y + node.h / 2, r: node.w / 2 });
      case "intermediate":
      case "end":
        return svgEl("circle", { cx: node.x + node.w / 2, cy: node.y + node.h / 2, r: node.w / 2 });
      case "gatewayX":
      case "gatewayAnd": {
        const p = [
          [node.x + node.w / 2, node.y],
          [node.x + node.w, node.y + node.h / 2],
          [node.x + node.w / 2, node.y + node.h],
          [node.x, node.y + node.h / 2],
        ];
        return svgEl("polygon", { points: p.map(function (pt) { return pt.join(","); }).join(" ") });
      }
      case "note": {
        const poly = [
          [node.x, node.y], [node.x + node.w, node.y],
          [node.x + node.w, node.y + node.h], [node.x, node.y + node.h],
        ];
        return svgEl("polygon", { points: poly.map(function (pt) { return pt.join(","); }).join(" ") });
      }
      default:
        return svgEl("rect", {
          x: node.x, y: node.y, width: node.w, height: node.h,
          rx: node.type === "pool" ? 0 : 10, ry: node.type === "pool" ? 0 : 10,
        });
    }
  }

  function drawNode(parent, node) {
    const g = svgEl("g", {
      class: "node" + (state.selected && state.selected.kind === "node" && state.selected.id === node.id ? " selected" : ""),
      "data-id": node.id,
    });

    const shape = shapeFor(node);
    shape.setAttribute("class", "node-shape");
    shape.setAttribute("fill", "var(--node-fill)");
    shape.setAttribute("stroke", "var(--node-stroke)");
    shape.setAttribute("stroke-width", "1.6");
    if (node.type === "end") shape.setAttribute("stroke-width", "3.2");
    if (node.type === "start") shape.setAttribute("stroke-width", "2.4");
    if (node.type === "intermediate" || node.type === "end") {
      // внутренняя окружность для событий
    }
    if (node.type === "note") {
      shape.setAttribute("stroke-dasharray", "5 4");
    }
    g.appendChild(shape);

    // внутренние символы
    if (node.type === "end") {
      g.appendChild(svgEl("circle", {
        cx: node.x + node.w / 2, cy: node.y + node.h / 2, r: node.w / 2 - 5,
        fill: "none", stroke: "var(--node-stroke)", "stroke-width": "2",
      }));
    }
    if (node.type === "intermediate") {
      g.appendChild(svgEl("circle", {
        cx: node.x + node.w / 2, cy: node.y + node.h / 2, r: node.w / 2 - 4,
        fill: "none", stroke: "var(--node-stroke)", "stroke-width": "1.4",
      }));
    }
    if (node.type === "gatewayAnd") {
      g.appendChild(svgEl("text", {
        x: node.x + node.w / 2, y: node.y + node.h / 2 + 6,
        "text-anchor": "middle", "font-size": "20", "font-weight": "700",
        fill: "var(--node-stroke)",
      })).textContent = "+";
    }
    if (node.type === "gatewayX") {
      g.appendChild(svgEl("text", {
        x: node.x + node.w / 2, y: node.y + node.h / 2 + 6,
        "text-anchor": "middle", "font-size": "20", "font-weight": "700",
        fill: "var(--node-stroke)",
      })).textContent = "×";
    }
    if (node.type === "userTask") {
      g.appendChild(svgEl("circle", {
        cx: node.x + node.w - 14, cy: node.y + 14, r: 5,
        fill: "none", stroke: "var(--node-stroke)", "stroke-width": "1.4",
      }));
      g.appendChild(svgEl("path", {
        d: "M " + (node.x + node.w - 19) + " " + (node.y + 25) +
           " a 6 6 0 0 1 10 0",
        fill: "none", stroke: "var(--node-stroke)", "stroke-width": "1.4",
      }));
    }
    if (node.type === "serviceTask") {
      g.appendChild(svgEl("rect", {
        x: node.x + node.w - 22, y: node.y + 8, width: 14, height: 14,
        rx: 2, fill: "none", stroke: "var(--node-stroke)", "stroke-width": "1.4",
      }));
      g.appendChild(svgEl("path", {
        d: "M " + (node.x + node.w - 15) + " " + (node.y + 12) +
           " v 6 M " + (node.x + node.w - 19) + " " + (node.y + 15) + " h 8",
        stroke: "var(--node-stroke)", "stroke-width": "1.2", fill: "none",
      }));
    }
    if (node.type === "pool" || node.type === "lane") {
      const headerW = node.type === "pool" ? 28 : 22;
      g.appendChild(svgEl("line", {
        x1: node.x + headerW, y1: node.y,
        x2: node.x + headerW, y2: node.y + node.h,
        stroke: "var(--node-stroke)", "stroke-width": "1",
      }));
      const label = svgEl("text", {
        x: node.x + headerW / 2, y: node.y + node.h / 2 + 4,
        "text-anchor": "middle", "font-size": "10",
        fill: "var(--node-stroke)",
        transform: "rotate(-90 " + (node.x + headerW / 2) + " " + (node.y + node.h / 2) + ")",
      });
      label.textContent = node.name || (node.type === "pool" ? "Пул" : "Дорожка");
      g.appendChild(label);
    } else {
      const label = svgEl("text", {
        x: node.x + node.w / 2, y: node.y + node.h / 2 + 4,
        "text-anchor": "middle", "font-size": "12",
        fill: "var(--node-stroke)",
      });
      label.textContent = node.name || NODE_LABELS[node.type] || "";
      g.appendChild(label);
    }

    parent.appendChild(g);
  }

  function drawFlow(parent, flow) {
    const a = findNode(flow.from);
    const b = findNode(flow.to);
    if (!a || !b) return;

    const g = svgEl("g", {
      class: "flow" + (state.selected && state.selected.kind === "flow" && state.selected.id === flow.id ? " selected" : ""),
      "data-id": flow.id,
    });

    const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2;
    const x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;

    // точка выхода из фигуры B по направлению к центру A
    const dx = x1 - x2, dy = y1 - y2;
    const tx = dx === 0 ? 0 : (b.w / 2) / Math.abs(dx);
    const ty = dy === 0 ? 0 : (b.h / 2) / Math.abs(dy);
    const t = Math.min(tx || 1e9, ty || 1e9, 1);
    const ex = x2 + dx * t, ey = y2 + dy * t;

    const line = svgEl("line", {
      x1: x1, y1: y1, x2: ex, y2: ey,
      stroke: "var(--flow)", "stroke-width": "1.6",
    });
    line.setAttribute("class", "flow-path");
    if (flow.type === "message") line.setAttribute("stroke-dasharray", "6 4");
    if (flow.type === "association") {
      line.setAttribute("stroke-dasharray", "2 3");
      line.setAttribute("stroke-width", "1.2");
    }
    g.appendChild(line);

    // наконечник стрелки
    if (flow.type !== "association") {
      const angle = Math.atan2(ey - y1, ex - x1);
      const len = 9;
      const ax = ex - Math.cos(angle) * len;
      const ay = ey - Math.sin(angle) * len;
      const ox = Math.sin(angle) * 4.5;
      const oy = Math.cos(angle) * 4.5;
      g.appendChild(svgEl("polygon", {
        points: ex + "," + ey + " " + (ax + ox) + "," + (ay + oy) + " " + (ax - ox) + "," + (ay - oy),
        fill: "var(--flow)",
      }));
    } else {
      // ромб для ассоциации
      g.appendChild(svgEl("circle", {
        cx: ex, cy: ey, r: 3.5, fill: "var(--flow)",
      }));
    }

    parent.appendChild(g);
  }

  function updateSelectionUI() {
    el.inspectorEmpty.hidden = !!state.selected;
    el.inspectorNode.hidden = !(state.selected && state.selected.kind === "node");
    el.inspectorFlow.hidden = !(state.selected && state.selected.kind === "flow");

    // маркер изменения размера
    if (state.selected && state.selected.kind === "node") {
      const node = findNode(state.selected.id);
      el.selectionInfo.textContent = NODE_LABELS[node.type] + " «" + node.name + "»";
      el.propName.value = node.name;
      el.propNodeType.value = node.type;
      const rect = el.stage.getBoundingClientRect();
      el.sizeHandle.style.display = "block";
      el.sizeHandle.style.left = (node.x + node.w) * state.zoom - 6 + "px";
      el.sizeHandle.style.top = (node.y + node.h) * state.zoom - 6 + "px";
    } else if (state.selected && state.selected.kind === "flow") {
      const flow = findFlow(state.selected.id);
      const a = findNode(flow.from), b = findNode(flow.to);
      el.selectionInfo.textContent = "Поток: " + FLOW_LABELS[flow.type];
      el.propFlowType.value = flow.type;
      el.flowEnds.textContent = "От «" + (a ? a.name : "?") + "» к «" + (b ? b.name : "?") + "»";
      el.sizeHandle.style.display = "none";
    } else {
      el.selectionInfo.textContent = "Ничего не выбрано";
      el.sizeHandle.style.display = "none";
    }
  }

  // ------------------------------------------------------------------
  // Валидация схемы
  // ------------------------------------------------------------------
  function validate() {
    if (!state.nodes.length && !state.flows.length) {
      setStatus("Готово", "");
      return;
    }

    const hasStart = state.nodes.some(function (n) { return n.type === "start"; });
    const hasEnd = state.nodes.some(function (n) { return n.type === "end"; });

    const warnings = [];
    if (hasStart && hasEnd) {
      const incoming = {}, outgoing = {};
      state.flows.forEach(function (f) {
        if (f.type !== "sequence") return;
        outgoing[f.from] = outgoing[f.from] || 0;
        incoming[f.to] = incoming[f.to] || 0;
        outgoing[f.from]++;
        incoming[f.to]++;
      });
      state.nodes.forEach(function (n) {
        if (n.type === "start" && !outgoing[n.id]) warnings.push("У старта нет исходящего потока");
        if (n.type === "end" && !incoming[n.id]) warnings.push("У конца нет входящего потока");
      });
    }
    if (!hasStart) warnings.push("Отсутствует стартовое событие");
    if (!hasEnd) warnings.push("Отсутствует конечное событие");

    if (warnings.length) {
      setStatus("Внимание: " + warnings[0], "warn");
    } else {
      setStatus("Схема корректна", "ok");
    }
  }

  // ------------------------------------------------------------------
  // Действия над схемой
  // ------------------------------------------------------------------
  function addNode(type, x, y) {
    const def = NODE_DEFAULTS[type];
    if (!def) return;
    saveSnapshot();
    const node = {
      id: uid("n"), type: type, name: def.name,
      x: Math.round(x), y: Math.round(y),
      w: def.w, h: def.h,
    };
    state.nodes.push(node);
    state.selected = { kind: "node", id: node.id };
    render();
    setStatus("Добавлен элемент: " + NODE_LABELS[type], "");
  }

  function addFlow(from, to) {
    if (from === to) return;
    saveSnapshot();
    const flow = { id: uid("f"), type: "sequence", from: from, to: to };
    state.flows.push(flow);
    state.selected = { kind: "flow", id: flow.id };
    render();
    setStatus("Создан поток", "");
  }

  function deleteSelected() {
    if (!state.selected) return;
    saveSnapshot();
    if (state.selected.kind === "node") {
      const id = state.selected.id;
      state.nodes = state.nodes.filter(function (n) { return n.id !== id; });
      state.flows = state.flows.filter(function (f) { return f.from !== id && f.to !== id; });
      setStatus("Элемент удалён", "");
    } else {
      state.flows = state.flows.filter(function (f) { return f.id !== state.selected.id; });
      setStatus("Поток удалён", "");
    }
    state.selected = null;
    render();
  }

  function clearAll() {
    if (!state.nodes.length && !state.flows.length) return;
    saveSnapshot();
    state.nodes = [];
    state.flows = [];
    state.selected = null;
    render();
    setStatus("Схема очищена", "");
  }

  // ------------------------------------------------------------------
  // События интерфейса
  // ------------------------------------------------------------------
  document.querySelectorAll(".tool").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll(".tool").forEach(function (b) { b.classList.remove("active"); });
      btn.classList.add("active");
      state.tool = btn.dataset.tool;
      state.flowStart = null;
      render();
    });
  });

  el.stage.addEventListener("mousedown", function (e) {
    if (e.target === el.stage || e.target === el.svg) {
      const rect = el.svg.getBoundingClientRect();
      const x = (e.clientX - rect.left) / state.zoom;
      const y = (e.clientY - rect.top) / state.zoom;

      if (NODE_TYPES.indexOf(state.tool) !== -1) {
        addNode(state.tool, x - NODE_DEFAULTS[state.tool].w / 2, y - NODE_DEFAULTS[state.tool].h / 2);
        return;
      }
      if (state.tool === "select" || state.tool === "flow") {
        state.selected = null;
        el.svg.classList.remove("hidden");
        render();
      }
    }
  });

  el.svg.addEventListener("mousedown", function (e) {
    const nodeG = e.target.closest ? e.target.closest(".node") : null;
    const flowG = e.target.closest ? e.target.closest(".flow") : null;

    if (state.tool === "select") {
      if (nodeG) {
        // выделение и начало перетаскивания
        const id = nodeG.dataset.id;
        state.selected = { kind: "node", id: id };
        const node = findNode(id);
        const rect = el.svg.getBoundingClientRect();
        const startX = e.clientX, startY = e.clientY;
        const origX = node.x, origY = node.y;
        let moved = false;

        function move(ev) {
          if (!moved) { saveSnapshot(); moved = true; }
          node.x = origX + (ev.clientX - startX) / state.zoom;
          node.y = origY + (ev.clientY - startY) / state.zoom;
          render();
        }
        function up() {
          document.removeEventListener("mousemove", move);
          document.removeEventListener("mouseup", up);
        }
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
        render();
        return;
      }
      if (flowG) {
        state.selected = { kind: "flow", id: flowG.dataset.id };
        render();
        return;
      }
      state.selected = null;
      render();
    } else if (state.tool === "flow") {
      if (nodeG) {
        const id = nodeG.dataset.id;
        if (!state.flowStart) {
          state.flowStart = id;
          setStatus("Выберите второй элемент для потока", "");
          state.selected = { kind: "node", id: id };
          render();
        } else if (state.flowStart !== id) {
          addFlow(state.flowStart, id);
          state.flowStart = null;
        }
      }
    }
  });

  // двойной щелчок — редактирование названия элемента
  el.svg.addEventListener("dblclick", function (e) {
    const nodeG = e.target.closest ? e.target.closest(".node") : null;
    if (nodeG) {
      const node = findNode(nodeG.dataset.id);
      const value = window.prompt("Название элемента:", node.name);
      if (value !== null) {
        saveSnapshot();
        node.name = value.trim() || node.name;
        render();
      }
      return;
    }
    const flowG = e.target.closest ? e.target.closest(".flow") : null;
    if (flowG) {
      const flow = findFlow(flowG.dataset.id);
      const value = window.prompt("Тип потока (sequence / message / association):", flow.type);
      if (value && FLOW_TYPES.indexOf(value.trim()) !== -1) {
        saveSnapshot();
        flow.type = value.trim();
        render();
      }
    }
  });

  // изменение размера
  el.sizeHandle.addEventListener("mousedown", function (e) {
    if (!state.selected || state.selected.kind !== "node") return;
    const node = findNode(state.selected.id);
    if (!node) return;
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY;
    const origW = node.w, origH = node.h;

    function move(ev) {
      node.w = Math.max(24, origW + (ev.clientX - startX) / state.zoom);
      node.h = Math.max(24, origH + (ev.clientY - startY) / state.zoom);
      render();
    }
    function up() {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });

  // клавиатура
  document.addEventListener("keydown", function (e) {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      deleteSelected();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
    } else if (e.key === "Escape") {
      state.tool = "select";
      state.flowStart = null;
      state.selected = null;
      document.querySelectorAll(".tool").forEach(function (b) {
        b.classList.toggle("active", b.dataset.tool === "select");
      });
      render();
    }
  });

  // свойства элемента
  el.propName.addEventListener("input", function () {
    if (state.selected && state.selected.kind === "node") {
      const node = findNode(state.selected.id);
      if (node) { node.name = el.propName.value; render(); }
    }
  });

  el.propNodeType.addEventListener("change", function () {
    if (state.selected && state.selected.kind === "node") {
      const node = findNode(state.selected.id);
      if (node) { saveSnapshot(); node.type = el.propNodeType.value; render(); }
    }
  });

  el.propFlowType.addEventListener("change", function () {
    if (state.selected && state.selected.kind === "flow") {
      const flow = findFlow(state.selected.id);
      if (flow) { saveSnapshot(); flow.type = el.propFlowType.value; render(); }
    }
  });

  // кнопки панели
  document.getElementById("btnUndo").addEventListener("click", undo);
  document.getElementById("btnRedo").addEventListener("click", redo);

  document.getElementById("btnZoomIn").addEventListener("click", function () { setZoom(state.zoom + 0.1); });
  document.getElementById("btnZoomOut").addEventListener("click", function () { setZoom(state.zoom - 0.1); });
  document.getElementById("btnFit").addEventListener("click", fitToScreen);

  function setZoom(z) {
    state.zoom = Math.min(2.5, Math.max(0.25, Math.round(z * 100) / 100));
    render();
  }

  function fitToScreen() {
    if (!state.nodes.length) { setZoom(1); return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    state.nodes.forEach(function (n) {
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h);
    });
    const rect = el.stage.getBoundingClientRect();
    const sx = (rect.width - 40) / Math.max(1, maxX - minX);
    const sy = (rect.height - 40) / Math.max(1, maxY - minY);
    state.zoom = Math.min(2, Math.max(0.25, Math.round(Math.min(sx, sy) * 100) / 100));
    render();
  }

  document.getElementById("btnDeleteNode").addEventListener("click", deleteSelected);
  document.getElementById("btnDeleteFlow").addEventListener("click", deleteSelected);
  document.getElementById("btnClear").addEventListener("click", clearAll);

  document.getElementById("btnTheme").addEventListener("click", function () {
    document.body.classList.toggle("dark");
    localStorage.setItem(THEME_KEY, document.body.classList.contains("dark") ? "dark" : "light");
  });

  if (localStorage.getItem(THEME_KEY) === "dark") document.body.classList.add("dark");

  // сохранение / загрузка / экспорт / импорт
  document.getElementById("btnSave").addEventListener("click", function () {
    persist();
    setStatus("Схема сохранена в браузере", "ok");
  });

  document.getElementById("btnLoad").addEventListener("click", function () {
    if (loadFromStorage()) {
      state.selected = null;
      render();
      setStatus("Схема загружена из браузера", "ok");
    } else {
      setStatus("Сохранённая схема не найдена", "warn");
    }
  });

  document.getElementById("btnExportSvg").addEventListener("click", exportSvg);
  document.getElementById("btnExportJson").addEventListener("click", exportJson);

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime || "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportSvg() {
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(el.svg);
    download("process.svg", source, "image/svg+xml");
    setStatus("Файл process.svg сформирован", "ok");
  }

  function exportJson() {
    download("process.json", JSON.stringify({ nodes: state.nodes, flows: state.flows }, null, 2), "application/json");
    setStatus("Файл process.json сформирован", "ok");
  }

  document.getElementById("btnImportJson").addEventListener("click", function () {
    el.fileImport.click();
  });

  el.fileImport.addEventListener("change", function (e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const data = JSON.parse(String(reader.result));
        if (data && Array.isArray(data.nodes) && Array.isArray(data.flows)) {
          saveSnapshot();
          state.nodes = data.nodes;
          state.flows = data.flows;
          state.selected = null;
          render();
          setStatus("Схема импортирована из «" + file.name + "»", "ok");
        } else {
          setStatus("Некорректный формат JSON", "error");
        }
      } catch (err) {
        setStatus("Ошибка чтения файла JSON", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  // ------------------------------------------------------------------
  // Старт
  // ------------------------------------------------------------------
  loadFromStorage();
  render();
})();
