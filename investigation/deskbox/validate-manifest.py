import json, re, sys

p = sys.argv[1]
m = json.load(open(p, encoding="utf-8"))
errs, warns, notes = [], [], []

TOP_DOC = {"root", "elements", "state", "collections", "settings", "sources", "script", "popovers", "capsule"}
TOP_PROSE = {"name", "icon"}  # 正文第 6 行提到 manifest.icon / manifest.name，但 37 个样例都没出现
for k in m:
    if k not in TOP_DOC and k not in TOP_PROSE:
        errs.append(f"top-level 未知键: {k}")
    elif k in TOP_PROSE:
        notes.append(f"top-level '{k}' 只在正文出现、样例里没有（校验器若 strict 可能拒）")

COMPONENTS = {"Stack","Grid","Card","Text","List","CheckBox","Button","IconButton","Input","TextArea",
              "Select","Segmented","Slider","Toggle","NumberBox","StatCard","KeyValueRow","BarList",
              "RingGauge","RadialGauge","ProgressBar","ProgressRow","Image","Tabs","Canvas","Markdown",
              "CodeBlock","DropZone","CalendarGrid","ZStack","ItemsGrid","ModuleStack","Table","Chart",
              "HeatmapGrid","DatePicker","ColorPicker","Rating","FileChip","ControlTile","FlipView",
              "SplitView","SplitButton","DropDownButton","SelectorBar","InfoBadge","InfoBar","TeachingTip","RichText"}
ACTIONS = {"http.request","url.open","source.refresh","state.set","toast.show","reminder.notify",
           "collection.prepend","collection.update","collection.remove","collection.clear",
           "script.run","popover.open","popover.close","popover.toggle","text.transform","ai.run",
           "file.writeText","file.writeText.append","file.pick","job.cancel","system.control"}

els = m["elements"]
props = set(m.get("settings", []) and [s["key"] for s in m["settings"]])
state_keys = set(m.get("state", {}))
cols = set(m.get("collections", {}))
src_ids = {s.get("id") for s in m.get("sources", []) if s.get("id")}

# 1. root + reference integrity + reachability
if m["root"] not in els:
    errs.append(f"root '{m['root']}' 不在 elements 里")
refs = set()
seen = set()

def walk(eid, path):
    if eid in seen:
        return
    if eid not in els:
        errs.append(f"{path}: 引用了不存在的元素 '{eid}'")
        return
    seen.add(eid)
    el = els[eid]
    if "children" in el:
        for c in el["children"]:
            wt = f"{path}->{eid}"
            refs.add(c)
            walk(c, wt)
    if "itemTemplate" in el:
        refs.add(el["itemTemplate"])
        walk(el["itemTemplate"], f"{path}->{eid}(itemTemplate)")

walk(m["root"], "root")
unreach = set(els) - seen
if unreach:
    errs.append(f"不可达（定义了但没被引用）的元素: {sorted(unreach)}")

# 2. element types / action types / collection + source references
def check_action(a, where):
    t = a.get("type")
    if t not in ACTIONS and not (isinstance(t, str) and "." in t and t.split(".")[0] in {"http","url","source","state","toast","reminder","collection","script","popover","text","ai","file","job","system","pomodoro","clipboard","audio","launcher","file","device"}):
        errs.append(f"{where}: action type 未在文档出现: {t}")
    if t == "http.request":
        for need in ("method", "url", "body"):
            if need not in a:
                errs.append(f"{where}: http.request 缺 {need}")
        if a.get("method") not in {"GET","POST","PUT","PATCH","DELETE"}:
            errs.append(f"{where}: http.request method 非法: {a.get('method')}")
        if a.get("url") != "${$settings.serverUrl}/api/mutate":
            errs.append(f"{where}: url 不是 mutate 端点")
    for k in ("then",):
        for sub in a.get(k, []):
            check_action(sub, where + ".then")
    if "guard" in a:
        pass

for eid, el in els.items():
    if el.get("type") not in COMPONENTS:
        errs.append(f"{eid}: 元素 type 未在文档出现: {el.get('type')}")
    for c in el.get("children", []):
        if c not in els:
            errs.append(f"{eid}.children: '{c}' 不存在")
    if "itemTemplate" in el and el["itemTemplate"] not in els:
        errs.append(f"{eid}.itemTemplate: '{el['itemTemplate']}' 不存在")
    if el.get("type") == "List":
        if "items" in el and isinstance(el["items"], str) and el["items"] not in cols and not el["items"].startswith("${"):
            errs.append(f"{eid}.items 指向未声明的 collection: {el['items']}")
    for key in ("onClick", "onToggle"):
        if key in el:
            acts = el[key] if isinstance(el[key], list) else [el[key]]
            for a in acts:
                check_action(a, f"{eid}.{key}")

for s in m.get("sources", []):
    if s.get("targetCollection") and s["targetCollection"] not in cols:
        errs.append(f"source {s.get('id')}: targetCollection '{s['targetCollection']}' 未在 collections 声明")
    if s.get("type") == "httpJson" and "itemsPath" not in s:
        errs.append(f"source {s.get('id')}: httpJson 缺 itemsPath")
    if s.get("type") == "calendar" and "targetCollection" in s:
        warns.append("calendar source 不需要 targetCollection")

# 3. placeholder token audit
DOC_FUNCS = {"uuid", "tz", "tzDiffLabel", "tzWorkState", "tzCity"}
TOK = re.compile(r"\$\{([^}]*)\}")
allowed_item_builtin = {"id", "rank", "timeText", "dateText", "index"}
fieldmap = set()
for s in m.get("sources", []):
    fm = s.get("fieldMap")
    if isinstance(fm, dict):
        fieldmap |= set(fm)

used_item_fields, used_cal, used_settings, used_state, used_funcs = set(), set(), set(), set(), set()
for eid, el in els.items():
    blob = json.dumps(el, ensure_ascii=False)
    for expr in TOK.findall(blob):
        for f in set(re.findall(r"\$item\.([A-Za-z0-9_]+)", expr)):
            used_item_fields.add(f)
        for f in set(re.findall(r"\$calendar\.([A-Za-z0-9_]+)", expr)):
            used_cal.add(f)
        for f in set(re.findall(r"\$settings\.([A-Za-z0-9_]+)", expr)):
            used_settings.add(f)
        for f in set(re.findall(r"state\.([A-Za-z0-9_]+)", expr)):
            used_state.add(f)
        for f in set(re.findall(r"\b([a-zA-Z_][A-Za-z0-9_]*)\s*\(", expr)):
            used_funcs.add(f)
        if "$value" in expr:
            if eid != "task_check":
                errs.append(f"{eid}: 用了 $value 但不在表单控件的 onToggle/onChange 里")

print("== $item.* 用到:", sorted(used_item_fields))
bad_item = used_item_fields - fieldmap - allowed_item_builtin
if bad_item:
    errs.append(f"$item.* 里没有在 fieldMap 显式映射、也不是内置字段: {sorted(bad_item)}")

print("== $calendar.* 用到:", sorted(used_cal), "(文档 token: date / monthTitle / weekday / lunar / lunarTitle / festival / subtitle / weekOfYear)")
DOC_CAL = {"date","monthTitle","weekday","lunar","lunarTitle","festival","subtitle","weekOfYear"}
if used_cal - DOC_CAL:
    errs.append(f"$calendar.* 未在文档出现: {sorted(used_cal - DOC_CAL)}")

print("== $settings.* 用到:", sorted(used_settings), "| 声明:", sorted(props))
if used_settings - props:
    errs.append(f"$settings.* 用了未声明的设置键: {sorted(used_settings - props)}")

print("== state.* 用到:", sorted(used_state), "| 声明:", sorted(state_keys))
DOC_RUNTIME_STATE = {"httpStatus", "httpError"}
if used_state - state_keys - DOC_RUNTIME_STATE:
    errs.append(f"state.* 用了未声明、也不是文档运行时键的字段: {sorted(used_state - state_keys - DOC_RUNTIME_STATE)}")

print("== 函数调用:", sorted(used_funcs))
if used_funcs - DOC_FUNCS:
    warns.append(f"表达式里调用了文档未列为可用函数的标识: {sorted(used_funcs - DOC_FUNCS)}")

# 4. unresolved tokens (模板里 ${} 之外是否还有未替换的奇怪写法)
print("== source ids:", sorted(src_ids), "| collections:", sorted(cols))

# 5. mutate body 是否与契约一致
body = els["task_check"]["onToggle"]["body"]
raw_body = json.dumps(body, ensure_ascii=False)
req_sample = {"mutationId": "deskbox-<UUID>", "items": [{"id": "<tid>", "rev": "<sha256>", "patch": {"status": "<done|todo>"}}]}
print("== mutate body 形状:", raw_body)
if set(body) != {"mutationId", "items"}:
    errs.append("mutate body 顶层键不是 {mutationId, items}")
if len(body["items"]) != 1 or set(body["items"][0]) != {"id", "rev", "patch"}:
    errs.append("mutate item 形状不是 {id, rev, patch}")
if body["items"][0]["rev"] != "${$item.rev}":
    errs.append("rev 没有从 ${$item.rev} 取")

print()
for n in notes: print("[NOTE]", n)
for w in warns: print("[WARN]", w)
for e in errs: print("[ERR ]", e)
print()
print("RESULT:", "PASS" if not errs else f"FAIL ({len(errs)} errors)", f"| {len(warns)} warnings")
