---
name: liushi-zongpu
description: |
  刘氏宗谱（柘城李原刘楼）的修谱实务能力入口。当用户询问如何续修/编修家谱、如何记录世系与处理失传过继、如何按字派取名与避讳、如何制定族规、如何在交付前质检族谱时激活。
  典型信号："怎么修家谱""这个孩子按哪辈取字""与祖先同名能不能用""失传/过继怎么记""印之前逐项检查一下""三世不修是什么意思"。
  不适用：单纯查某个族人是谁（史料检索，用 overview.md）、非宗族语境的命名、要求裁定姓名法律效力、把族规惩戒当作现代行动建议。
metadata:
  cangjie.generated-by: cangjie-tools v2.5.0
  cangjie.variant: single
  cangjie.bundle-id: bundle.liushi-zongpu
  cangjie.capability-count: 10
  cangjie.entrypoint-count: 1
---
# 刘氏宗谱（柘城李原刘楼） — 全书能力入口

## 触发与不触发

**适用**：与本书能力域相关的咨询与任务（见下方路由表的意图列）。
**不适用**：
- 单个族人的史料检索（谁是谁的父亲、某人属于第几世）——这是史料查询，不是方法论调用；用 overview.md 或直接查原谱。
- 非宗族语境的命名（公司项目代号、通用人名）与无字派传统的家族。
- 要求裁定姓名法律效力、强制他人改名。
- 把"斩之/讨之/弃之"等宗法惩戒当作可执行的现代行动建议。

## 核心原则（常驻速览，概览类问题读到这里即可回答）

1. 三世不修谓之不孝：连续三代不修谱即构成失职，修谱是周期性义务而非一次性工程。
2. 谱是纲线不是纪念册：无谱则族如珠玉无线、目无纲，记录体例服务于治理与可追溯。
3. 命名是对全族编码系统的写入：先明宗派，再按谱字，不臆造，各村一致。
4. 重名无妨，犯祖讳宜戒：违规分级处理，先判根本秩序问题，再判便利性问题。
5. 交付前逐项诊断：史料、命名、排序、身份、载体、治理六层，任一项不合格即须补正。
6. 强约束与可迭代并存：立规语气强硬，同时声明局限并把修订权交给后人。

## 能力路由（先读本表，按意图加载 1 张能力卡）

| 用户意图 | 先读 | 补读/备注 |
|---|---|---|
| 判断现在是否必须启动修谱；把容易拖延的维护事务变成硬义务；设定周期性重修的时间阈值 | references/capabilities/repair-trigger-timing.md | references/capabilities/pre-delivery-checklist.md、references/capabilities/three-horizon-acceptance.md |
| 评估长期工程的受益对象是否完整；为跨代项目写宗旨或验收标准 | references/capabilities/three-horizon-acceptance.md | references/capabilities/repair-trigger-timing.md、references/capabilities/origin-narrative.md |
| 写家族源流或迁徙史；在档案缺失时组织可信的历史叙事 | references/capabilities/origin-narrative.md | references/capabilities/revision-disclaimer.md、references/capabilities/three-horizon-acceptance.md |
| 设计或校验世系记录格式；把口述记忆转成可核验的结构化数据；检查子嗣数与列名是否一致 | references/capabilities/genealogy-record-format.md | references/capabilities/lineage-break-handling.md、references/capabilities/generational-name-compliance.md、references/capabilities/pre-delivery-checklist.md |
| 处理世系中的失传、过继、嗣子嗣孙、迁居记录；为连续性台账设计异常状态字段 | references/capabilities/lineage-break-handling.md | references/capabilities/genealogy-record-format.md、references/capabilities/pre-delivery-checklist.md |
| 查询刘氏族规的具体条款；为群体制定覆盖制度性事项的行为准则 | references/capabilities/clan-rules-five-domains.md | references/capabilities/generational-name-compliance.md、references/capabilities/naming-violation-triage.md |
| 为新生儿按辈分取字；校验名字是否符合本族字派；散居各支核对同辈用字是否一致；修谱批量录入时按世代核字 | references/capabilities/generational-name-compliance.md | references/capabilities/naming-violation-triage.md、references/capabilities/genealogy-record-format.md |
| 发现多名族人犯讳或重名时决定优先改哪些；判断某类命名问题是否必须退回 | references/capabilities/naming-violation-triage.md | references/capabilities/generational-name-compliance.md、references/capabilities/pre-delivery-checklist.md |
| 为交付的规范或字派写局限声明；设计后人修订的授权条款 | references/capabilities/revision-disclaimer.md | references/capabilities/pre-delivery-checklist.md、references/capabilities/origin-narrative.md |
| 族谱付印前做最后一轮逐项体检；接手重建的旧档案判断失真与补录点；把"已知局限"变成具体检查结论 | references/capabilities/pre-delivery-checklist.md | references/capabilities/revision-disclaimer.md、references/capabilities/naming-violation-triage.md、references/capabilities/genealogy-record-format.md、references/capabilities/repair-trigger-timing.md |

**非能力类查询**：
- 书名/作者/章节/整书概览 → references/overview.md
- 术语解释 → references/glossary.md
- 决策规则速查（不需要原文依据时） → references/cheatsheet.md
- 完整意图与关键词索引（本表未覆盖的意图先查这里） → references/capability-index.md

## 加载规则

- 每次任务先读本文件，再按路由表加载 **1** 张能力卡；任务明确跨域时最多加载 2 张。
- 概览/书名类问题不加载能力卡，用「核心原则」与 overview.md 回答。
- 路由表与 capability-index.md 都无法命中的意图，明确告知超出本书范围，不要硬套。

## 边界与判停

- 字派字表缺失或存疑时停止取字，记为待议项交族人共商，不自行补字。
- 谱面无法裁定各村用字差异时停止判定，不擅自认定某一村正确。
- 诊断出连续两代以上先人名讳不可述时，标记阻断项，不得直接交付。
- 用户问题超出宗族谱牒语境时明确告知范围，不硬套本谱方法。
