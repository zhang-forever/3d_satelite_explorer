# 免费静态镜像

此构建模式面向无法访问 `chatgpt.site` 的访客，生成可独立托管的静态文件。页面、贴图、浏览器计算 Worker 和轨道快照都由静态托管提供，访客不需要请求原站的数据接口。构建成功不代表已经发布。

线上镜像使用 `.github/workflows/pages.yml` 列出的 18 个目录。各目录使用独立快照，缺少任一输入会使发布构建失败。

## 发布状态

GitHub Pages 使用 Actions 从 `main` 构建并发布 [轨道场](https://zhang-forever.github.io/3d_satelite_explorer/)。推送到主分支或手动运行 Publish orbital explorer 后，构建任务校验静态目录，部署任务将 `out/` 发布到 github-pages 环境。无需单独的发布分支。

## 数据更新

`public/data/gp/` 中的 18 份已有快照随主分支保存。定时数据刷新由 `refresh-data.yml` 管理，刷新范围以其分组参数为准。Actions 机器人推送的数据提交可通过手动运行发布流程上线。单次发布不保证目录已刷新，实际数据年龄以各文件时间为准。手动更新示例：

```bash
npm run data:update -- --groups active,stations
# active: <数量> records; fetched <时间>; current
# stations: <数量> records; fetched <时间>; current
```

`active` 是完整公开目录，正常应在一万条以上；如果只有几十条，说明上游当时返回了不完整的快照，不要用这份数据构建或发布。`stations` 正常为十几到二十条。更新脚本只逐条校验记录格式，不限制条数，所以数量异常不会被脚本本身拦下，必须看输出确认。

服务端在上游不可用时会把 `public/data/gp/<group>.json` 当作内置快照返回。这时分组响应带 `source: "bundled"`，数据状态面板显示「内置快照」和实际记录数，避免把不完整的回退数据当成完整目录。

`project/scripts/data/update-static-data.mjs` 将记录和请求状态保存在本地 `.cache/static-data/<group>.json`，包含拒绝访问标记。迁移到其他执行环境时，应保留这些状态。

- 成功下载必须是非空、且每条记录都有效的 OMM 数组，才会替换上次数据。
- 网络错误、无效 JSON、空数组或服务失败时，保留原记录、`fetchedAt` 和错误信息，并至少冷却 2 小时。
- `403`、`404` 保留阻断状态，不自动重新下载；维护者核查源站和出口后再处理。
- 条件请求返回 `304` 时保留原下载时间，只更新 `checkedAt` 作为校验时间。
- 没有任何有效快照时，更新命令失败，不生成伪造或空目录；脚本本身不部署网站。
- 清理状态目录会丢失冷却和阻断记录，应避免用删缓存代替排查。页面按实际查看时间判断快照是否过期，暂停模拟不会改变数据年龄。

浏览器仍用 SGP4 计算所选时刻的位置；画面运动不代表每秒从源站下载新数据。「刷新数据」读取最近发布的快照，不能让 GitHub Pages 立即向 CelesTrak 下载。

## 本地准备与检查

```bash
npm ci --no-audit --no-fund
node project/scripts/data/update-static-data.mjs --bootstrap-only
node project/scripts/build/build-static.mjs
node project/scripts/build/validate-static-output.mjs
```

首次准备会优先读取已验证的 `.cache/celestrak` 或现有 `public/data/gp` 文件。若本地没有保存的数据，可显式指定自己公开站点的 API 作为启动来源：

```bash
node project/scripts/data/update-static-data.mjs --bootstrap-only --bootstrap-url https://YOUR-PUBLIC-SITE/
```

这个启动来源仅在准备阶段由更新脚本读取，数据会复制到镜像自己的文件中；访客不会经原站代理访问数据。启动导入保留原获取时间。常规更新直接向 CelesTrak 请求，不使用启动站点。

输出包括 `out/index.html`、`out/index.rsc`、`out/_next/static`、地球贴图、`out/data/catalogs.json` 和 `out/data/gp/<group>.json`。构建从此仓库源码运行 Next.js，使用独立 `.next-static` 目录，按 Pages 的项目子路径生成 Worker 和资源 URL，不复用旧生产包。

`project/scripts/build/validate-static-output.mjs` 检查选定目录、记录数量和真实下载时间一致，并核对 HTML 的资源、webpack public path、RSC 与图标。页面交互与实际网络访问另由浏览器检查。

## 发布参考

资料：[configure-pages 的权限](https://github.com/actions/configure-pages/blob/v5/action.yml)、[GitHub Pages 工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)、[Pages 限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)、[定时任务限制](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)、[CelesTrak 数据使用说明](https://celestrak.org/NORAD/documentation/gp-data-formats.php)。
