#!/usr/bin/env node

'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Budgets are ratchets that track legitimate content growth (12 locale packs,
// samples, skills). Raise them intentionally when new content is justified; the
// per-file cap stays fixed to catch accidental large-blob embeds.
// Application styles add 18 paired presets plus the independent creative scaffold
// (57 design/CSS/layout assets), their catalog, recipe and runtime consumer. Complete
// content/navigation tone and detail-field tokens are retained in every standalone preset.
// Complete navigation designs add navigation tokens to each template, paired
// CSS mode overrides and matching guidance in each complete design.md source.
// Paired CSS also retains scoped detail-canvas and toolbar contrast corrections.
// Restored selected-item shadows include the common CSS rule and template guidance.
// All 34 themes now ship three-file bundles; 15 migrated themes add CSS and layout assets.
// Navigation borders add three state tokens, top-tab surfaces and shared CSS consumers.
// Anonymous form submission guidance adds about 14 KiB of required runtime skill content.
// app-entry/fix-theme commands and WAF-safe authoring guidance push the gzipped tarball
// past the previous 2128 KiB ratchet (CI Node 20 gzip runs ~2 KiB heavier than newer Node).
// Device code login adds one packaged runtime module and its CLI/i18n documentation.
// Retain modest growth headroom and round budgets to 16 KiB boundaries.
// Merging the theme preview/query guidance with Local Agent adds runtime modules
// and skills, including the JavaScript Plan renderer replacing the Python dependency.
// Measured combined package (Node 22): 2,273,268 compressed bytes,
// 8,602,259 unpacked bytes and 647 files. Retain modest cross-Node gzip headroom.
// Data-management UI measures 2,296,797 tarball bytes on Node 20;
// retain under 16 KiB headroom across supported compression runtimes.
// Composable UI authoring guide: 2,314,474 compressed bytes on Node 20.
// Batch runtime/schema support measures 2,329,197 compressed bytes on Node 24;
// retain less than 16 KiB of cross-runtime gzip headroom.
// Combined main and process/integration content measures 2,364,935 bytes on
// Node 24; retain under 16 KiB of compression headroom across supported Nodes.
// Automation triggers, guarded updates, lifecycle operations and conditional actors
// bring the package to 2,390,301 compressed bytes on Node 24 (692 files).
// Round to the next 16 KiB boundary with cross-runtime compression headroom.
// Offline feedback screenshots, test comparisons and user guidance measure
// 2,410,795 compressed bytes on Node 24; retain the next 16 KiB boundary.
// Feedback plus native form views measures 2,419,790 bytes on Node 22; this limit fits.
// Task filters, lookup runtime and their reference examples bring the merged
// package to 2,439,886 compressed bytes on CI Node 20 (9,099,864 unpacked,
// 707 files). Retain less than 32 KiB of cross-runtime compression headroom.
// Native cool-card CLI and its independent skill add ~8 KiB compressed.
// Native cool-card import sample and design guidance need one additional 16 KiB gzip step.
// Combined formula configuration/examples and offline feedback reports, npm dry-run:
// Node 24.19.0: 2,442,200 compressed; Node 26.4.0: 2,417,070 compressed.
// Both: 9,111,642 unpacked bytes / 709 files. Keep cross-runtime gzip headroom.
// Keep byte budgets on 16 KiB boundaries; per-file limits are unchanged.
// Formula component querying and exact-name guidance measure 2,460,061 bytes
// on Node 22; retain the next 16 KiB boundary across compression runtimes.
// Merged formula and personal-workflow capabilities measure 2,504,841 compressed
// bytes on Node 20. Retain less than 32 KiB of cross-runtime gzip headroom.
// PR #638 merged with main: Node 20.20.2 measures 2,496,932 compressed
// bytes. Round to the next 16 KiB boundary with less than 16 KiB headroom.
// Combined personal-workflow and native data-card content measures 2,528,519
// compressed bytes on Node 20; retain the next 16 KiB boundary.
// Merged formula support, native cards and import sample: Node 20 measures
// 2,517,672 compressed bytes; retain the next 16 KiB boundary.
// Combined personal workflows, native data cards and cool-card tooling measure
// 2,552,878 compressed bytes on Node 20; retain less than 32 KiB runtime headroom.
// Native print templates add seven runtime modules, six reusable scenario samples,
// and a skill with three guides. With main's AI app helper, Node 26 measures
// 2,576,926 compressed bytes;
// keep a small allowance for Node 20's different npm compression output.
// Combined main and Solution Center templates measure 2,622,928 compressed
// bytes on Node 22; retain the next 16 KiB boundary across packaging runtimes.
// Beginner account/tool guidance: Node 20.18.1 measures 2,627,647 compressed
// bytes (Node 26 is smaller). Keep the next 16 KiB compression boundary.
// Main's task-transfer and scheduled-end-condition changes combined with feedback
// guidance measure 2,634,130 compressed bytes on Node 20; this cap still fits.
// Node 20 CI measures 2,643,136 compressed bytes for the merged 10.23 package.
// Retain the next 16 KiB boundary; unpacked, entry and single-file caps stay fixed.
// Stacked 10.25 templates plus 10.23 message/responsive features (Node 20.18.1):
// 2,654,371 compressed bytes; next 16 KiB boundary retains CI npm headroom.
// Consent-based GitHub setup adds one runtime module and user guidance:
// Node 20.18.1 measures 2,637,999 compressed bytes; next 16 KiB boundary.
// 合并主干插件与权限指引、千问免登后，Node 24 实测 gzip 为 2,711,034 字节；取下一档 16 KiB 边界。
// 合并字段权限校验与最新主干后，Node 20 实测 2,722,740 压缩字节；取下一档 16 KiB 边界。
// Bounded task scheduling and host delegation guidance: Node 22 measures
// 2,739,274 compressed bytes; retain the next 16 KiB boundary.
// Optional form-write preflight/readback adds one runtime module and 12 localized
// diagnostics. Node 22: 2,740,836 compressed / 10,076,126 unpacked bytes, 801 files.
// Reusable form data-source sample replaces repeated inline Skill boilerplate.
// Node 22: 2,738,625 compressed / 10,066,044 unpacked bytes, 801 files.
// AI Yida terminology and localized metric labels: CI Node 20.20.2 measures
// 2,736,203 compressed bytes / 800 files; retain the next 16 KiB boundary.
// Combined scheduling, data verification, page data-source and main terminology:
// Node 20.18.1 measures 2,748,801 compressed / 10,094,680 unpacked bytes, 803 files.
// Plan skeleton defaults, project examples and structured preflight: Node 22
// measures 2,738,622 compressed bytes; retain the next 16 KiB boundary.
// Shared asset deadlines and progressive preview: Node 20 measures 2,754,122 bytes;
// retain the next 16 KiB boundary, without changing file or entry caps.
// Fast JSON execution context, mandatory CSS generator and shared input guidance add three runtime files.
// Node 20 measures about 2,706 KiB compressed and 9,920 KiB unpacked; keep bounded headroom.
// Form data seeding, schema guards, and the Canvas sample merged with main
// measure 2,789,968 compressed bytes on Node 20.18.1. Use the next 16 KiB boundary.
// Nested connector JSON compilation, account maintenance and explicit historical
// form upgrades combined with main: CI Node 20.20.2 measures 2,803,299 compressed
// bytes / 10,248,580 unpacked bytes, 814 files. Advance byte ratchets one 16 KiB
// step for this shipped content; entry and single-file limits stay unchanged.
// Native portal configuration adds the schema builder, CLI and component guide.
// Portal and PR #701 together measure 2,827,540 packed bytes on Node 20.18.1.
// Merged display + DataV package, Node 20.20.2 / npm 10.9.9: 2901748 bytes; round to the next 16 KiB boundary.
// main integration on Node 22 measured 2944337 compressed bytes; next 16 KiB boundary.
// Final theme/card integration on Node 22.22.3: 2,957,336 packed bytes; next 16 KiB boundary.
// Native DataV lifecycle CLI and its dedicated skill: Node 20.18.1 measures
// 2,836,272 compressed / 10,363,078 unpacked bytes, 820 files.
// Advance to the next 16 KiB boundaries; keep the per-file cap unchanged.
// DataV component/interaction and application-theme guidance: Node 20.18.1
// measures 2,852,227 compressed bytes; retain the next 16 KiB boundary.
// Process sample guards and sandbox refresh together measure 2,867,335 packed bytes on Node 23.
// Digital employee approval adds five public skill documents: Node 20.18.1
// measures 2,890,220 packed bytes, about 10 KiB above main. Advance one 16 KiB step.
// Main integration on Node 22.22.3: 2,984,663 packed bytes; next 16 KiB boundary.
// Theme preservation, card fixes and chart-colors integration on Node 22.22.3:
// 3,004,717 packed bytes; advance only to the next 16 KiB boundary.
// Analysis CLI and its Skill add two packaged files; next 16 KiB compressed step.
// App i18n measures 3,038,728 compressed bytes on Node 20.18.1;
// advance one 16 KiB step for the shipped runtime and guidance.
// Resource translation adapters, JSX/TSX migration and format guidance add six
// shipped files. Node 20 measures 3,052,057 compressed bytes; next 16 KiB step.
// Device login plus main's theme/report guidance: Node 20 measures 3,032,129
// compressed bytes. Advance one 16 KiB step; the per-file cap stays unchanged.
// Combined app i18n and Codex Windows authentication: Node 20.18.1 measures
// 3,070,547 compressed bytes. Advance one 16 KiB step; per-file cap stays fixed.
// QwenWork organization login previously measured 3,050,045 packed bytes on Node 22.
// Existing-app guidance measures 3,056,271 compressed bytes on Node 20.20.2.
// The combined package measures 3,065,058 bytes on Node 20 and 22.
// Round up to the next 16 KiB boundary.
// App i18n plus current organization login, import and native process creation:
// Node 20 measures about 3.095 MB; retain the next 16 KiB boundary.
// 草稿版本命令、会话追踪与对应 Skill：CI Node 20.20.2 实测
// 3,100,586 压缩字节；按既有规则推进至下一档 16 KiB 边界。
// Four QwenWork design/CSS/layout bundles and their guide add 13 shipped files.
// Node 20.18.1: 3,126,631 compressed / 11,281,381 unpacked bytes, 900 entries.
// Advance byte limits to the next 16 KiB boundary; keep the single-file cap fixed.
// Mascot scene catalog, generation guidance and export metadata measure
// 3,131,114 packed bytes on Node 20.18.1; advance one 16 KiB boundary.
// Batch recovery, native Excel and approver changes together measure 3,152,677
// packed bytes on Node 20. Allow room for small additions across releases.
// Existing-app inspection and impact checks add a skill, a guide and two runtime modules.
// App editing, preview and regression skills plus detail-button verification:
// 3,299,553 compressed bytes, 11,855,737 unpacked bytes and 944 files together on Node 20.
const MAX_TARBALL_BYTES = 3232 * 1024;
// Round unpacked content to the next 16 KiB boundary.
// Data-management UI adds 3 runtime/catalog files and 3 skill/reference files.
// Measured 8,678,362 bytes / 654 entries; retain less than 32 KiB headroom.
// Column emphasis adds runtime options and one skill reference: measured
// 8,704,842 bytes / 655 entries on Node 20; next 16 KiB boundary.
// Token/CSS reference and guide: 8,722,920 unpacked bytes / 656 entries;
// retain less than 16 KiB headroom, without changing per-file or entry limits.
// Current-approver queries add one runtime module and localized query guidance.
// The isolated main-based package measures about 8.34 MiB / 657 files on Node 20.
// Front/backend navigation handoff, readback audit and 12 localized diagnostics:
// Node 20 measures 2,325,817 compressed / 8,754,863 unpacked bytes, still 657 files.
// Process field diagnostics, permission compilation and START package support add
// four runtime files plus one skill reference (about 31 KiB including locale/docs updates).
// Batch data support adds two runtime modules and a skill reference. Measured
// 8,771,375 unpacked bytes / 664 files; round to the next 16 KiB boundary.
// Current-approver scans add one runtime module and multilingual query guidance.
// Measured 8,784,392 bytes / 665 files on Node 20; next 16 KiB boundary.
// Shared node skills and role compilation/readback add four packaged files.
// Measured 8,798,736 bytes / 669 entries; next 16 KiB boundary.
// Owner/role/field permission helpers, matrix availability and their shared guide:
// measured 8,817,431 unpacked bytes / 681 entries; next 16 KiB boundary.
// Restore original resource gates, strict rules, examples and pass-through
// contracts across the shared references; retain the next 16 KiB boundary.
// Main's front/backend handoff and runtime 0.1.4 metadata plus the restored
// process/integration contracts measure 8,867,368 unpacked bytes / 681 files.
// Automation/permission runtime features add eight modules. Three task guides
// cover triggers, maintenance and management; related node/condition topics stay
// in their existing guides. Merging main also adds its detail-log module and
// localized help. Node 24 measures 8,968,987 unpacked bytes / 693 files.
// Native form views bring the merged package to 8,996,291 bytes on Node 22.
// Retain the next 16 KiB boundary for the combined package.
// Application task contracts, page template and skill add five packaged files.
// Combined content measures 9,006,669 bytes; retain the next 16 KiB boundary.
// Application task filter schemas and portable option loading measure 9,022,266
// unpacked bytes; retain the next 16 KiB boundary without raising tarball limits.

// Offline feedback reports add one runtime module and four skill/reference files.
// Screenshot staging, comparisons and user guidance measure 9,008,896 unpacked
// bytes / 698 files on Node 26; retain the next 16 KiB boundary.
// Feedback plus native form views measures 9,036,200 bytes on Node 22.
// Merged task-center, form-view and feedback package: 2,412,020 compressed,
// 9,090,404 unpacked bytes / 706 entries; next 16 KiB boundary.
// Personal task filter examples add one shared skill reference.
// Measured 9,099,864 unpacked bytes / 707 entries; next 16 KiB boundary.
// Portable workflow readers, optional progress/filter components and their guide
// measure about 9.15 MB unpacked / 712 files on Node 20. Compression remains
// within the existing cap; retain the next 16 KiB unpacked boundary.
// Native data cards add two CLI modules, one skill and 12-locale help (~9.07 MB total).
// Retain the next 16 KiB boundary; the tarball and per-file caps stay unchanged.
// Native multi-chart builder and its self-contained configuration guide measure
// 9,086,358 unpacked bytes / 705 entries on Node 26; next 16 KiB boundary.
// Broadcast runtime and its self-contained skill reference add ~21 KiB; next 16 KiB boundary.
// Explicit native-card routing guidance is present in both host rules and skill metadata.
// Cool-card runtime, skill and reference: 9,137,177 bytes / 710 files on Node 26.
// External dws installation guidance and localized notices: 9,144,203 bytes,
// still 710 files; round the unpacked budget to the next 16 KiB boundary.
// Native cool-card design guide and import-ready brief add one sample and one reference.
// Offline feedback adds one runtime module and four skill/reference files.
// Combined formula/feedback content retains the next 16 KiB boundary.
// Native field-runtime binding and its complete regression examples:
// Node 24: 9,139,711 unpacked bytes / 711 files (2 new packaged files).
// Exact formula-name validation, component-type query and required guidance:
// Node 26: 9,163,220 unpacked bytes / 711 files; next 16 KiB boundary.
// Native form views add their runtime, skill and localized documentation to
// formula support; retain the next 16 KiB boundary for the merged content.
// Combined Node 22 package: 2,468,324 compressed / 9,194,708 unpacked bytes,
// 713 files. Keep the compressed and single-file caps unchanged.
// Combined formula and workflow content measures 9,309,589 unpacked bytes;
// retain the next 16 KiB boundary for the merged package.
// PR #638 plus main: 9,278,325 unpacked bytes on Node 20; next 16 KiB boundary.
// The combined package measures 9,387,803 unpacked bytes. Retain less than
// 32 KiB headroom across supported packaging runtimes; per-file limits stay fixed.
// Combined package: 9,377,402 unpacked bytes on Node 20; next 16 KiB boundary.
// The merged package measures 9,493,590 unpacked bytes; next 16 KiB boundary.
// Custom buttons merged with personal workflows and native cards:
// Node 22 measures 9,526,388 unpacked bytes / 740 files. Next 16 KiB boundary.
// Native zero-value configuration adds two runtime modules and a skill guide:
// Independent category/legend choices and ask-human guidance bring this to
// 9,521,185 unpacked bytes / 741 files on Node 26; next 16 KiB boundary.
// Combined buttons, live-test fixes and report controls (Node 22):
// 2,573,647 compressed bytes / 9,556,794 unpacked bytes / 743 files.
// Keep less than 16 KiB compressed headroom and the next 16 KiB unpacked boundary.
// Print templates plus main's AI app helper measure 9,640,515 bytes / 761 files on Node 26.
// Keep the next 16 KiB boundary and the existing 512 KiB per-file cap.
// Issue contribution account checks add one runtime module: 9,653,376 unpacked bytes
// on Node 26 before generated command docs; retain the next 16 KiB boundary.
// Solution Center templates add one runtime module and one focused skill:
// Node 26 measures 9,680,243 unpacked bytes / 764 files; retain the next 16 KiB boundary.
// Template preparation and bounded failure recovery: Node 26 measures 9,692,651
// unpacked bytes. Round up one 16 KiB block; file and tarball caps stay unchanged.
// Form-member/self-select runtime and guide: 9,672,548 unpacked bytes / 764 files
// on Node 22. Retain the next 16 KiB boundary; compressed and per-file caps stay fixed.
// Combined templates, dynamic actors and refreshed release notes (Node 26):
// 9,711,827 unpacked bytes / 766 files. Retain the next 16 KiB boundary.
// PR #619 merged with main: 9,695,540 unpacked bytes on Node 23.
// Task transfer adds its runtime, guide and 12-locale messages; next 16 KiB boundary.
// Templates plus task transfer, timer fixes and refreshed release notes (Node 22):
// 9,734,817 unpacked bytes / 768 files; next 16 KiB boundary, gzip cap unchanged.
// Container-aware responsive diagnostics and the reusable Canvas scaffold add
// two published files. Keep a small byte margin for npm metadata variance.
// Task-driven responsive guidance measures 9,676,524 unpacked bytes at 12b8b0d0;
// the wording cleanup measures 9,676,590 bytes / 764 files on Node 26.
// Retain the next 16 KiB boundary; compressed, entry and per-file caps stay fixed.
// Form-member/self-select runtime and guide: 9,672,548 unpacked bytes / 764 files
// on Node 22. Retain the next 16 KiB boundary; compressed and per-file caps stay fixed.
// Responsive guidance combined with main's dynamic personnel sources measures
// 9,694,016 unpacked bytes / 766 files on Node 26; next 16 KiB boundary.
// Beginner feedback guidance and localized incident context: 9,701,569 bytes,
// still 766 files. Keep the next 16 KiB boundary; other budgets stay unchanged.
// PR #619 merged with main: 9,695,540 unpacked bytes on Node 23.
// Task transfer adds its runtime, guide and 12-locale messages; next 16 KiB boundary.
// Combined responsive/feedback and main package: 9,733,108 bytes / 769 files
// on Node 20. Keep the next 16 KiB boundary and the existing single-file cap.
// Combined with native form-message management and settings-link delivery:
// Node 26 measures 9,768,800 unpacked bytes / 772 files. Next 16 KiB boundary.
// GitHub setup merged into 10.23: 9,781,786 unpacked bytes / 773 files on Node 26.
// Scope-aware native task links and the portable DingTalk opener add two runtime
// modules and aligned guidance: 9,798,841 unpacked bytes on Node 26.
// The stacked 10.25 budget below includes Solution Center templates as well.
// Combined stacked 10.25 package measures 9,808,079 unpacked bytes on Node 20.
// Retain the next 16 KiB boundary without changing the single-file limit.
// Templates/message features plus main's GitHub setup (Node 20.18.1):
// 9,821,065 unpacked bytes / 775 files; next 16 KiB boundary, gzip cap unchanged.
// Combined templates, scoped task navigation and page-theme guidance (Node 20):
// 9,840,407 unpacked bytes / 777 files; next 16 KiB boundary, gzip cap unchanged.
// QwenWork create-app/create-page guidance and beta metadata add 3,449 bytes:
// Node 20.18.1 measures 9,850,164 unpacked bytes / 777 files. Use the next
// 16 KiB boundary; compressed, entry-count and single-file limits stay fixed.
// 合并 main 的业务交付规范后实测解包为 9,997,954 字节；取下一档 16 KiB 边界，单文件上限保持不变。
// 合并后的解包体积为 10,015,765 字节；取下一档 16 KiB 边界，单文件上限保持不变。
// 当前组织免登与搭建提示规则：Node 26 实测 10,033,033 解包字节 / 797 文件。
// 按既有 16 KiB 分档容纳新增运行时与技能内容；压缩包、文件数及单文件上限不变。
// Locale-preserving form updates, guarded writes and usage guidance measure
// 10,046,556 unpacked bytes; retain the next 16 KiB boundary.
// Node Babel entry, explicit presets and shared dependency copying: 10,045,128 bytes.
// The dependency reduction is measured separately from this main-package budget.
// Task execution policy, localized diagnostics and guidance measure
// 10,068,127 unpacked bytes; retain the next 16 KiB boundary.
// Plan skeleton and preflight guidance measure 10,067,952 unpacked bytes;
// retain the next 16 KiB boundary. Entry and single-file caps stay unchanged.
// Shared asset deadlines and preview guidance measure 10,110,619 unpacked bytes.
// Fast design generation adds a renderer adapter, input example and two guides.
// Node 20 measures 10,131,579 unpacked bytes; retain the next 16 KiB boundary.
// Fast/concurrency plus main file-upload support: Node 20 measures 10,198,629 bytes;
// retain the next 16 KiB boundary. Compressed and single-file caps stay unchanged.
// Native view rename and action-column button commands add runtime and skill
// content. Round the unpacked limit to the next 16 KiB boundary.
// Process seed, declared field bindings and opt-in empty subform reads add one
// packaged workflow reference. Merged Node 23 measurement: 10,226,230 bytes /
// 813 files, 2,614 bytes above the previous limit. Use the next 16 KiB boundary;
// compressed, entry-count and individual-file limits stay unchanged.
// PR #701 merged with main@742304e5 measures 10,272,799 unpacked bytes
// before this budget note (814 files). Use the next 16 KiB boundary;
// compressed, entry-count and single-file limits stay unchanged.
// Portal catalog, editable exports and theme patches add runtime and skill content.
// After merging app metadata and agent runtime updates, Node 20 measures
// 10,282,883 unpacked bytes. Use the next 16 KiB boundary.
// The same merge measures 10,333,800 unpacked bytes across 818 entries.
// Merged display + DataV package, Node 20.20.2 / npm 10.9.9: 10550269 bytes; round to the next 16 KiB boundary.
// DataV catalogue/config reader and its component guide measure 10,392,845
// unpacked bytes on Node 20; retain the next 16 KiB boundary. Gzip cap stays fixed.
// DataV theme creation/editing and capability guidance measures 10,406,101
// unpacked bytes / 822 files; retain the next 16 KiB boundary.
// Canvas source export and its skill guidance measure 10,421,638 bytes on Node 20.
// Round to the next 16 KiB boundary.
// The native report/DataV orchestration skill and its routing metadata add ~8 KiB.
// Integrated package measured 10598408 unpacked bytes; next 16 KiB boundary.
// Final theme/card integration: 10,594,585 unpacked bytes, still 837 entries.
// Process sample safeguards and default-view readback together measure 10,461,568 unpacked bytes.
// The bounded feedback command log and its exporter need the next 16 KiB step.
// Safe date clearing adds one runtime module and focused Skill/locale guidance.
// Node 20.18.1: baseline 10,485,069 bytes / 828 files; candidate 10,497,922 / 829.
// Advance exactly one 16 KiB unpacked step; compressed and per-file caps stay fixed.
// Digital employee guidance measures 10,521,531 unpacked bytes (+23,438 vs main).
// Round to the next 16 KiB boundary; the per-file cap remains unchanged.
// Main integration measures 10,678,375 unpacked bytes; next 16 KiB boundary.
// Divider migration adds three runtime modules and one Skill; retain 16 KiB steps.
// The same integration measures 10,741,233 unpacked bytes across 852 entries.
// Native-display regression fixes and linked-card guide: next 16 KiB boundary.
// Analysis command, contracts and Skill measure 10,788,569 bytes before final wording.
// Advance two 16 KiB steps; keep the per-file cap unchanged.
// Restored report/theme guidance and tile/card column boundaries measure
// 10,813,364 unpacked bytes on Node 20. Advance one 16 KiB step;
// compressed size, entry count and per-file caps remain unchanged.
// Aligned sample help, recovery command contracts and complete usage guidance
// measure 10,817,736 unpacked bytes on Node 20. Advance one 16 KiB step.
// App i18n extraction, guarded migration, task verification and Canvas guidance:
// Node 20.18.1 measures 10,863,123 unpacked bytes / 872 files.
// Round to the next 16 KiB boundary; keep the single-file limit unchanged.
// The same resource/source additions measure 10,909,053 unpacked bytes.
// Device login plus main's theme/report guidance: 10,843,081 unpacked bytes.
// Advance one 16 KiB step; the per-file cap stays unchanged.
// Device login plus programmable-card surface diagnostics: Node 20 measures
// 10,855,291 unpacked bytes. Advance one 16 KiB step for the combined runtime.
// Combined app i18n, device authorization and card guards measure about 10.95 MB
// unpacked on Node 20; advance to the next 16 KiB boundary.
// Codex Windows persistence/readback, explicit storage diagnostics and their guide
// measure 10,875,401 unpacked bytes on Node 20.18.1, +20,110 bytes over main.
// Advance one 16 KiB step; compressed and single-file caps stay unchanged.
// Typed auth-diagnostic discovery, storage failure notes and the Skill stop rule
// bring Node 20 unpacked content to 10,879,672 bytes; next 16 KiB boundary.
// Combined app i18n and authentication diagnostics measure 10,970,240 unpacked
// bytes on Node 20.18.1; advance one 16 KiB step for the merged shipped content.
// QwenWork organization login previously measured 10,902,088 unpacked bytes.
// Existing-app migration, split and modernization guidance adds one shared workflow
// and scoped consumer links. Node 20 measures 10,910,080 unpacked bytes;
// advance one 16 KiB content step and retain the per-file cap.
// Conditional automation deletion measures 10,923,329 unpacked bytes on Node 20.
// With QwenWork login and both main changes, Node 20 and 22 measure
// 10,945,745 unpacked bytes. Round up to the next 16 KiB boundary.
// The merged runtime, parameter contracts and active guidance measure about
// 11.05 MB unpacked; retain the next 16 KiB boundary and the single-file cap.
// 同一发布包实测 11,069,811 解包字节，推进一档 16 KiB；单文件上限不变。
// PR 与 main 的 Fast 主题修复合并测试时为 11,076,545 字节；再推进一档 16 KiB。
// The same two shipped files measure 11,294,936 unpacked bytes; next 16 KiB step.
// The same combined build measures 11,374,078 unpacked bytes.
// Batch operations, report filters and aggregate linkage measure 11,588,344
// unpacked bytes on Node 20.20.2. Round up to the next 16 KiB boundary.
// Member permission probes, runtime approval actions and detail pages together
// with automation editing, execution checks and form actions on Node 20.
// Node 20.20.2 measured 11,749,538 bytes. Round up to the next 16 KiB.
// With the authentication provider, Node 20.20.2 measures 11,803,577 unpacked bytes.
// Instance comments measure 11,816,334 unpacked bytes on Node 22.
// Comment attachment metadata and bounded downloads add 6,848 unpacked bytes.
// Keep the tarball and per-file limits unchanged; allow 8 KiB for this capability.
const MAX_UNPACKED_BYTES = 11584 * 1024;
// Plan confirmation payload and explicit part rebase add two runtime modules.
// app-entry/fix-theme commands and the WAF-safe authoring guidance add three packaged files.
// Shared source-repair diagnostics and their skill contract add two packaged files.
// Theme scope, brand-scale and palette validation add three runtime modules;
// removing the application-styles/navigation-styles catalogs offsets two files.
// Device code login adds one packaged runtime module.
// App theme upgrades add two CLI modules and an independent skill with its migration guide.
// Retain two entries of headroom; per-file limits remain unchanged.
// Shared node references split six node categories and four common settings;
// automation command/spec details move out of entry skills (+11 files).
// Content shrinks overall (8,794,095 unpacked bytes); byte budgets stay fixed.
// Remove the two obsolete process reference redirects after updating consumers.
// Main adds the shared integration detail-log module.
// Portable task lookup options add one runtime module.
// Native form-view runtime and self-contained skill add two packaged files.
// Native form-view runtime and self-contained skill add two packaged files.
// Native card management and application setting links add exactly three packaged files.
// Native broadcast support adds exactly two packaged files.
// Cool-card runtime plus its skill and protocol reference add exactly three files.
// Formula support and offline feedback reports bring the total to 709 files.
// Formula runtime/examples bring it to 711; native form views add two files.
// Shared formula CLI/manifest/help parameter definitions add one runtime file.
// Node 22: 2,469,301 compressed / 9,198,911 unpacked bytes; byte caps unchanged.
// The combined formula and workflow package contains 726 published files.
// Native data-card runtime, skills and references add seven files to main.
// The merged workflow and native data-card package contains 733 files.
// The combined workflow, data-card and cool-card package contains 738 files.
// Custom buttons and native report zero-value controls add five packaged files.
// Include the shared AI application eligibility helper merged from main.
// Native form-message management adds exactly three packaged files; retain two entries of headroom.
// Dynamic personnel sources add one runtime module and one skill reference.
// Account/tool onboarding adds one progressively loaded feedback reference.
// Unpacked and per-file limits remain unchanged.
// Administrator task transfer adds exactly one runtime module and one skill guide.
// Solution Center templates add their runtime and skill to the stacked release.
// GitHub setup keeps installation/detection separate from account actions.
// Shared page navigation and task-center navigation add exactly two packaged files.
// 合并 main 的业务总结参考文档后，包含 beta 可选安装器的包实测为 796 个文件。
// 新增应用主题状态共享模块；Node 20 实测 798 文件，字节预算保持不变。
// One shared Node Babel entry replaces all standalone imports.
// QwenWork's shared link-presentation guide adds one packaged reference.
// The task-concurrency runtime adds exactly one packaged module.
// Independent Fast theme generation adds one runtime module; byte budgets are unchanged.
// Main file-upload support adds three packaged files.
// The dedicated native portal skill adds one packaged entry.
// Merged display + DataV package, Node 20.20.2 / npm 10.9.9: 834 required package entries.
// DataV adds exactly one runtime module and one skill document.
// One DataV reader module and one configuration reference add two package files.
// Native DataV query updates add one runtime module and one focused skill guide.
// Measured on Node 26: 2,834,173 packed / 10,436,340 unpacked bytes, 824 files.
// Byte and per-file budgets remain unchanged; account only for these two shipped files.
// The report-to-native-datav orchestration skill adds one packaged entry.
// Integrated package contains 837 required entries.
// Feedback submission and attachment handling add two runtime modules.
// Local feedback diagnostics add one runtime module.
// The single-record date-clear helper adds exactly one packaged file.
// Digital employee approval adds its entry and four focused references.
// Main adds nine packaged files to the existing 837-file feature package.
// Divider migration adds exactly four shipped files.
// chart-colors adds exactly one runtime module and one public Skill.
// Portal readback verifier, linked-card composition and its guide add three shipped files.
// The programmable-card Skill adds its entry, two host guides and a dashboard-only design reference.
// Shared command usage definitions add exactly one runtime file; byte caps stay unchanged.
// The native-report custom-page Skill adds one entry and two focused references.
// App i18n adds five runtime modules, one Canvas sample and one focused guide.
// Device authorization adds exactly one shipped runtime module.
// The merged device authorization module adds one entry to the app i18n package.
// Two auth runtime modules and one scoped login reference add exactly three files.
// One shared existing-app workflow is the only additional packaged file.
// Conditional automation deletion adds one shipped runtime module.
// 仅新增 app-version.js、trace-context.js 和 yida-app-version/SKILL.md。
// QwenWork mascot catalog and generation/hosting guide add exactly two shipped
// files. Raster originals stay outside npm; the catalog uses verified PC URLs.
// The combined build ships 906 files, including the seed receipt lock.
// Batch processing adds three runtime modules and a guide. Aggregate queries
// and form linkage add two modules, bringing the 917-file package to 923.
// Include the runtime modules and skill references measured together above.
// The external authentication provider adds one runtime module.
// Instance comments add one runtime module, lib/app/comment.js.
// One runtime module: lib/app/comment-attachments.js.
const MAX_ENTRY_COUNT = 944;
const MAX_SINGLE_FILE_BYTES = 512 * 1024;

const REQUIRED_PACKAGE_FILES = [
  'lib/auth/codex-windows.js',
  'lib/auth/diagnose.js',
  'yida-skills/skills/yida-login/references/codex-windows.md',
  ...['analysis-metric', 'analysis-chart', 'analysis-echarts']
    .map(name => `lib/samples/yida-custom-chart-comp/${name}.canvas.jsx`),

  'yida-skills/skills/yida-digital-employee-approval/SKILL.md',
  ...['access', 'data-and-privacy', 'operations', 'workbench']
    .map(name => `yida-skills/skills/yida-digital-employee-approval/references/${name}.md`),
  'lib/core/form-date-clear.js',
  'yida-skills/skills/report-to-native-datav/SKILL.md',
  'lib/app/datav.js',
  'lib/app/datav-designer.js',
  'yida-skills/skills/yida-datav/references/components-and-configuration.md',
  'yida-skills/skills/yida-datav/SKILL.md',
  'lib/core/babel.js',
  'yida-skills/references/user-facing-summary.md',
  'lib/navigation/page-navigation.js',
  'lib/task-center/navigation.js',
  'lib/solution-template/solution-template.js',
  'yida-skills/skills/yida-solution-template/SKILL.md',
  'lib/feedback/github.js',
  'lib/feedback/github-setup.js',
  'lib/print-template/builder.js',
  'lib/print-template/codes.js',
  'lib/print-template/contract.js',
  'lib/print-template/detail.js',
  'lib/print-template/model.js',
  'lib/print-template/print-template.js',
  'lib/print-template/scenes.js',
  'lib/samples/yida-print-template/approval.json',
  'lib/samples/yida-print-template/codes.json',
  'lib/samples/yida-print-template/delivery.json',
  'lib/samples/yida-print-template/order.json',
  'lib/samples/yida-print-template/quotation.json',
  'lib/samples/yida-print-template/receipt.json',
  'yida-skills/skills/yida-print-template/SKILL.md',
  'yida-skills/skills/yida-print-template/references/detail.md',
  'yida-skills/skills/yida-print-template/references/guide.md',
  'yida-skills/skills/yida-print-template/references/scenarios.md',
  'lib/app/custom-button.js',
  'yida-skills/skills/yida-custom-button/SKILL.md',
  'lib/app/comment.js',
  'lib/app/form-message.js',
  'yida-skills/skills/yida-form-message/SKILL.md',
  'yida-skills/skills/yida-form-message/references/guide.md',
  'lib/task-center/workflow.js',
  'lib/task-center/workflow-loader.js',
  'lib/samples/yida-task-center/progress.canvas.jsx',
  'lib/samples/yida-task-center/filters.jsx',
  'yida-skills/skills/yida-canvas-data-binding/references/workflow-capabilities.md',
  'lib/task-center/contract.js',
  'lib/task-center/loader.js',
  'lib/task-center/lookups.js',
  'lib/task-center/scaffold.js',
  'lib/samples/yida-task-center/center.canvas.jsx',
  'yida-skills/skills/yida-task-center/SKILL.md',
  'yida-skills/skills/yida-task-center/references/task-filters.md',
  'lib/app/app-settings.js',
  'lib/app/data-card.js',
  'lib/app/data-card-builder.js',
  'lib/app/data-card-release.js',
  'lib/app/cool-card.js',
  'lib/samples/yida-cool-card/project-brief.json',
  'yida-skills/skills/yida-data-card/SKILL.md',
  'yida-skills/skills/yida-data-card/references/chart-config.md',
  'yida-skills/skills/yida-data-card/references/release.md',
  'yida-skills/skills/yida-cool-card/SKILL.md',
  'yida-skills/skills/yida-cool-card/references/configuration.md',
  'yida-skills/skills/yida-cool-card/references/design.md',
  'lib/feedback/report.js',
  'lib/feedback/command-log.js',
  'yida-skills/skills/yida-feedback/references/user-interaction.md',
  'yida-skills/skills/yida-feedback/SKILL.md',
  'yida-skills/skills/yida-feedback/references/report-input.md',
  'yida-skills/skills/yida-feedback/references/github-contribution.md',
  'yida-skills/skills/yida-feedback/references/github-setup.md',
  'lib/permission/permission-scope.js',
  'lib/permission/matrix-availability.js',
  'yida-skills/skills/yida-form-permission/references/row-field-access.md',
  'lib/integration/integration-message-roles.js',
  'lib/process/services/process-actor-config.js',
  'yida-skills/skills/yida-flow-node-config/SKILL.md',
  'yida-skills/skills/yida-flow-node-config/references/actors.md',
  ...['actions', 'fields', 'start', 'human', 'control', 'data', 'notifications', 'extensions', 'conditions-variables']
    .map(name => `yida-skills/skills/yida-flow-node-config/references/${name}.md`),
  'yida-skills/skills/yida-integration/references/cli-options.md',
  'yida-skills/skills/yida-integration/references/spec-authoring.md',
  'lib/style/data-manage-style.js',
  'lib/style/native-data-manage.js',
  'lib/style/data-manage-presets.json',
  'yida-skills/skills/yida-data-manage-ui/SKILL.md',
  'yida-skills/skills/yida-data-manage-ui/references/style-decisions.md',
  'yida-skills/skills/yida-data-manage-ui/references/token-and-css.md',
  'yida-skills/skills/yida-data-manage-ui/references/custom-layouts.md',
  'yida-skills/skills/yida-data-manage-ui/references/column-emphasis.md',
  'lib/app/app-theme.js',
  'lib/app/analysis.js',
  'yida-skills/skills/yida-analysis-query/SKILL.md',
  'lib/app/theme-source.js',
  'lib/app/mobile-brand-tokens.js',
  'lib/app/report-theme-tokens.js',
  'lib/report/analysis-presentation.js',
  ...['analysis-card-content', 'analysis-card-explorer', 'canvas-analysis-card']
    .map(name => `lib/samples/openyida-scaffold/${name}.canvas.jsx`),
  ...['analysis-metric', 'analysis-chart', 'analysis-echarts']
    .map(name => `lib/samples/yida-custom-chart-comp/${name}.canvas.jsx`),
  'yida-skills/skills/yida-programmable-card/references/independent-query-api.md',
  'yida-skills/skills/yida-programmable-card/references/presentation.md',
  'yida-skills/skills/yida-programmable-card/SKILL.md',
  'yida-skills/skills/yida-report-to-custom-page/SKILL.md',
  'yida-skills/skills/yida-report-to-custom-page/references/binding.md',
  'yida-skills/skills/yida-report-to-custom-page/references/query-api.md',
  'yida-skills/skills/yida-programmable-card/references/code-canvas.md',
  'yida-skills/skills/yida-programmable-card/references/native-report.md',
  'lib/core/theme-widget.js',
  'lib/app/nav-group-create.js',
  'yida-skills/skills/yida-design/references/responsive-layout.md',
  'yida-skills/skills/yida-design/sub_skill/ui-improve/SKILL.md',
  ...['application-coverage', 'backup-and-restore', 'component-replacement', 'confirmation']
    .map(name => `yida-skills/skills/yida-design/sub_skill/ui-improve/references/${name}.md`),
  'lib/app/upgrade-app-theme.js',
  'lib/app/agent-app-type.js',
  'lib/app/prepare-app-theme-upgrade.js',
  'lib/app/form-layout-upgrade.js',
  'lib/app/form-layout-migration.js',
  'lib/app/services/form-dividers.js',
  'yida-skills/skills/yida-form-layout-upgrade/SKILL.md',
  'yida-skills/skills/yida-upgrade-app-theme/SKILL.md',
  'yida-skills/skills/yida-upgrade-app-theme/references/page-migration.md',
  'bin/yida.js',
  'lib/core/managed-policy.js',
  'lib/auth/qwenwork-client.js',
  'lib/auth/qwenwork.js',
  'lib/app/create-form/batch.js',
  'lib/app/application-entry-urls.js',
  'lib/app/app-entry.js',
  'lib/app/inline-css-guard.js',
  'lib/app/canvas-icon-guard.js',
  'lib/app/canvas-navigation-guard.js',
  'lib/app/canvas-path-guard.js',
  'lib/samples/openyida-scaffold/canvas-navigation.jsx',
  'lib/samples/openyida-scaffold/canvas-admin-entry.jsx',
  'lib/samples/openyida-scaffold/canvas-view-state.jsx',
  'lib/samples/openyida-scaffold/file-upload-client.jsx',
  'lib/samples/openyida-scaffold/canvas-file-upload.jsx',
  'yida-skills/skills/yida-canvas-custom-page/references/file-upload.md',
  'yida-skills/skills/yida-canvas-custom-page/references/view-state-recovery.md',
  'yida-skills/skills/yida-canvas-data-binding/references/business-action-permissions.md',
  'lib/asset/asset-execution.js',
  'lib/app/canvas-icon-exports.json',
  'lib/design-plan/preview.js',
  'lib/design-plan/confirmation.js',
  'lib/design-plan/rebase.js',
  'lib/design-plan/entry-navigation.js',
  'lib/design-plan/navigation-policy.js',
  'yida-skills/skills/yida-app/references/entry-navigation.md',
  'yida-skills/skills/yida-app/workflow/incremental-preview.md',
  'yida-skills/skills/yida-create-form-page/references/batch-forms.md',
  'lib/core/utils.js',
  'lib/core/process-approver-query.js',
  'lib/core/source-repair.js',
  'lib/app/theme-scope.js',
  'lib/core/theme-brand-scale.js',
  'lib/design/palette-contrast.js',
  'yida-skills/references/source-repair.md',
  'lib/asset/asset-plan.js',
  'lib/asset/attachment-upload.js',
  'lib/process/services/process-actions.js',
  'lib/process/process-tasks.js',
  'yida-skills/skills/yida-data-management/references/process-task-transfer.md',
  'lib/process/services/process-field-permissions.js',
  'lib/process/services/process-form-fields.js',
  'lib/process/process-fields.js',
  'lib/permission/package-type.js',
  'lib/integration/integration-batch-data.js',
  'lib/integration/integration-data-retrieve.js',
  'yida-skills/skills/yida-integration/references/batch-data.md',
  'project/config.json',
  'scripts/postinstall.js',
  'yida-skills/SKILL.md',
  'yida-skills/skills-index.json',
  'yida-skills/skills/yida-requirement-analysis/references/experience-groups.md',
  'yida-skills/skills/yida-requirement-analysis/references/handoff.md',
  'yida-skills/skills/yida-design/references/navigation-decision.md',
  'yida-skills/skills/yida-design/references/theme-preview-images.json',
  'yida-skills/skills/yida-design/templates/theme-selector.html',
  'yida-skills/skills/yida-design/templates/design-themes/index.json',
  'yida-skills/skills/yida-design/templates/design-themes/basic-tokens.json',
  'lib/app/application-style.js',
  'yida-skills/skills/yida-design/references/application-style-library.md',
  'yida-skills/skills/yida-design/references/qwenwork-mascot-assets.md',
  'yida-skills/skills/yida-design/templates/design-themes/qwenwork-mascot-assets.json',
  'yida-skills/skills/yida-design/references/theme/application-style-recipes.css',
  ...require('../yida-skills/skills/yida-design/templates/design-themes/index.json').themes
    .flatMap(theme => [theme.templatePath, theme.cssTemplatePath, theme.formLayoutPath]
      .map(file => `yida-skills/skills/yida-design/${file}`)),
  'yida-skills/skills/yida-design/scripts/validate_design_themes.py',
  'lib/samples/openyida-scaffold/canvas-dialog.canvas.jsx',
  ...['shared', 'sidebar', 'side', 'top', 'mixed', 'dock', 'tabs', 'data', 'content'].map(name => `lib/samples/openyida-scaffold/canvas-nav/${name}.jsx`),
  'yida-skills/skills/yida-canvas-custom-page/references/dialog-guide.md',
];

const FORBIDDEN_PACKAGE_PREFIXES = [
  'agent/',
  'docs/',
  'scripts/e2e-real/',
  'scripts/eval/',
  'tests/',
  'yida-skills/skills/yida-design/references/style-designs/',
  'yida-skills/skills/yida-design/sub_skill/yida-design-plan/templates/design-themes/',
];

const ALLOWED_PACKAGE_SCRIPTS = new Set([
  'scripts/postinstall.js',
]);

const STATIC_RELATIVE_REQUIRE = /require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

function formatBytes(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

function sizeLimitMessage(label, actual, limit) {
  return `${label} is ${formatBytes(actual)} (${actual} bytes), above ${formatBytes(limit)} (${limit} bytes) by ${actual - limit} bytes`;
}

function getPackageBudgetErrors(pack) {
  const errors = [];
  if (pack.size > MAX_TARBALL_BYTES) {
    errors.push(sizeLimitMessage('tarball', pack.size, MAX_TARBALL_BYTES));
  }
  if (pack.unpackedSize > MAX_UNPACKED_BYTES) {
    errors.push(sizeLimitMessage('unpacked package', pack.unpackedSize, MAX_UNPACKED_BYTES));
  }
  if (pack.entryCount > MAX_ENTRY_COUNT) {
    errors.push(`package has ${pack.entryCount} files, above ${MAX_ENTRY_COUNT}`);
  }
  return errors;
}

function fail(message) {
  console.error('npm package validation failed:');
  console.error('  error ' + message);
  process.exit(1);
}

function resolveNpmBin() {
  if (process.env.OPENYIDA_NPM_BIN) {
    return process.env.OPENYIDA_NPM_BIN;
  }
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function runNpmPackDryRun() {
  const shouldCreateCache = !process.env.OPENYIDA_NPM_CACHE;
  const npmCache = shouldCreateCache
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-npm-cache-'))
    : process.env.OPENYIDA_NPM_CACHE;
  const npmBin = resolveNpmBin();
  const result = spawnSync(npmBin, ['pack', '--dry-run', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: npmCache, NPM_CONFIG_CACHE: npmCache },
    stdio: 'pipe',
  });
  if (shouldCreateCache) {
    fs.rmSync(npmCache, { recursive: true, force: true });
  }

  if (result.error) {
    fail(`failed to run ${npmBin}: ${result.error.message}. Set OPENYIDA_NPM_BIN to a valid npm executable if npm is not on PATH.`);
  }

  if (result.status === null) {
    fail(`${npmBin} pack --dry-run exited without a status${result.signal ? ` (signal: ${result.signal})` : ''}`);
  }

  if (result.status !== 0) {
    const output = result.stderr || result.stdout || `${npmBin} pack --dry-run failed with status ${result.status}\n`;
    process.stderr.write(output);
    process.exit(result.status);
  }

  try {
    const parsed = JSON.parse(result.stdout);
    return parsed[0];
  } catch (_error) {
    process.stderr.write(result.stdout);
    fail('npm pack --dry-run --json did not return valid JSON');
  }
}

function validateLargestFiles(files) {
  const sorted = [...files].sort((a, b) => b.size - a.size);
  const oversized = sorted.find(file => file.size > MAX_SINGLE_FILE_BYTES);
  if (oversized) {
    fail(sizeLimitMessage(oversized.path, oversized.size, MAX_SINGLE_FILE_BYTES));
  }

  return sorted.slice(0, 5).map(file => `${file.path} (${formatBytes(file.size)})`);
}

function validatePackageContents(files) {
  const packagePaths = new Set(files.map(file => file.path));

  for (const requiredPath of REQUIRED_PACKAGE_FILES) {
    if (!packagePaths.has(requiredPath)) {
      fail(`required runtime file is missing: ${requiredPath}`);
    }
  }

  const themeRoot = 'yida-skills/skills/yida-design/';
  const themeIndex = JSON.parse(fs.readFileSync(path.join(__dirname, '..', themeRoot, 'templates/design-themes/index.json'), 'utf8'));
  for (const theme of themeIndex.themes) {
    if (!packagePaths.has(themeRoot + theme.templatePath)) {
      fail(`shared theme template is missing: ${themeRoot + theme.templatePath}`);
    }
  }

  for (const filePath of packagePaths) {
    const forbiddenPrefix = FORBIDDEN_PACKAGE_PREFIXES.find(prefix => filePath.startsWith(prefix));
    if (forbiddenPrefix) {
      fail(`local-only path was included: ${filePath}`);
    }

    if (filePath.startsWith('scripts/') && !ALLOWED_PACKAGE_SCRIPTS.has(filePath)) {
      fail(`development script was included: ${filePath}`);
    }
  }

  validatePublishedScriptRequires(packagePaths);
}

// Publishing only a narrow scripts/ allowlist is safe only when packaged runtime
// modules do not still point at excluded development scripts.
function validatePublishedScriptRequires(packagePaths) {
  for (const packagePath of packagePaths) {
    if (!/\.(?:cjs|js|mjs)$/.test(packagePath)) {
      continue;
    }

    const sourcePath = path.join(__dirname, '..', packagePath);
    const source = fs.readFileSync(sourcePath, 'utf8');
    let match;
    while ((match = STATIC_RELATIVE_REQUIRE.exec(source)) !== null) {
      const resolvedBase = path.posix.normalize(path.posix.join(path.posix.dirname(packagePath), match[1]));
      if (!resolvedBase.startsWith('scripts/')) {
        continue;
      }
      const candidates = [resolvedBase, `${resolvedBase}.js`, `${resolvedBase}.json`, `${resolvedBase}/index.js`];
      if (!candidates.some(candidate => packagePaths.has(candidate))) {
        fail(`${packagePath} requires unpublished script: ${match[1]}`);
      }
    }
    STATIC_RELATIVE_REQUIRE.lastIndex = 0;
  }
}

function run() {
  const pack = runNpmPackDryRun();
  console.log(`Package measurements (Node ${process.version}): ${pack.size} tarball bytes, ${pack.unpackedSize} unpacked bytes, ${pack.entryCount} files`);
  const files = pack.files || [];
  validatePackageContents(files);
  const largestFiles = validateLargestFiles(files);

  const budgetErrors = getPackageBudgetErrors(pack);
  if (budgetErrors.length) {fail(budgetErrors.join('\n  error '));}

  console.log(
    `Package size OK: ${formatBytes(pack.size)} tarball, ${formatBytes(pack.unpackedSize)} unpacked, ${pack.entryCount} files`
  );
  console.log('Largest files: ' + largestFiles.join(', '));
}

if (require.main === module) {run();}

module.exports = { getPackageBudgetErrors, MAX_TARBALL_BYTES, MAX_UNPACKED_BYTES, MAX_ENTRY_COUNT };
