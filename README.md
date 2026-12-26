# 面试工坊 · JobReview

基于**个人简历**、**目标岗位 JD** 与**真实 GitHub 项目源码**构建的模拟面试与复盘系统。采用「对话驱动出题 + 本地可视化回顾工作台」模式，支持按**时间线（出题场次 / 练习日期）**和**技术类别**浏览检索、计时模拟答题、面试官追问链与掌握度追踪。

## 目录结构

```text
yxyjobreview/
├── index.html              # Web 工作台入口
├── styles/main.css         # Vanilla CSS 设计系统（支持亮色/深色主题）
├── scripts/
│   ├── app.js              # 总览、时间线、技术类别、模拟面试室与本地持久化逻辑
│   └── build-data.mjs      # 零依赖打包脚本：将 data/*.json 编译为 data/bundle.js
├── data/
│   ├── profile.json        # 候选人画像、目标岗位、已分析仓库与技术类别
│   ├── sessions.json       # 按时间组织的模拟面试场次
│   ├── questions.json      # 结构化题库（含代码锚点、追问链、参考要点与避坑提示）
│   └── bundle.js           # 自动生成的数据包（兼容直接双击 file:// 打开）
└── docs/
    ├── repo-analysis.md    # 仓库源码剖析笔记
    ├── resume.md           # 简历存档（待补充）
    └── target-jd.md        # 目标岗位 JD（待补充）
```

## 快速启动

1. **直接打开**：双击 `index.html` 即可浏览和练习（通过 `data/bundle.js` 加载数据）。
2. **本地服务（推荐）**：
   ```bash
   python3 -m http.server 8080
   # 或 npx serve .
   ```
   服务模式下会优先实时读取 `data/*.json` 文件。
3. **更新数据后重建离线包**：
   ```bash
   node scripts/build-data.mjs
   ```

## 对话驱动出题工作流

1. 将**个人简历**、**目标岗位 JD** 和新增的 **GitHub 仓库链接**发到对话。
2. 助手分析简历亮点与代码实现，新增场次到 `data/sessions.json`、新增题目到 `data/questions.json`，更新 `data/profile.json` 并运行 `node scripts/build-data.mjs`。
3. 在「模拟面试」模式中使用计时器口述 + 记录草稿，逐步展开追问链，自评标记「待重练 / 练习中 / 已掌握」。
4. 随时点击右上角导出 JSON 备份，发回对话即可根据你的薄弱项生成下一轮专项追问。

## 快捷键

- `/`：打开全局搜索（支持题号、关键词、代码文件名、标签、个人笔记）
- `Esc`：关闭弹窗
- `←` / `→`：模拟面试中切换上一题 / 下一题
- `Space`：模拟面试中展开 / 隐藏参考要点（非输入状态下）
