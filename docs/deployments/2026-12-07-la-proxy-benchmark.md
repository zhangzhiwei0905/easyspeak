# EasySpeak 服务器网络链路审计与洛杉矶节点容灾基准对比 - 2026-12-07

日期：2026-12-07 Asia/Shanghai  
环境：生产服务器 `aliyun` (`120.76.218.177`)，容器 `easyspeak-api-1` (`v0.27.15`)

## 1. 代理架构变更摘要

- **变更前**：mihomo `PROXY` 组指向 `AI-AUTO`（`url-test`，11 个机场 IEPL 节点），实际出口落在 `C 02 日本 IEPL专线 1.5x`（东京 IP `31.223.184.215`）。自有洛杉矶节点 `Jack`（`panel.amazingzz.xyz` -> `74.211.104.33`，Los Angeles, CA）虽在配置中且可用，但未被选中。
- **变更后**：
  1. 在 `/home/zhangzhiwei/clash/config.yaml` 新增 `LA-FALLBACK`（`type: fallback`，检测 `http://www.gstatic.com/generate_204`，`interval: 120`）：首选 **`Jack`（洛杉矶自建节点）**，当 `Jack` 失活时自动切换到 **`AI-AUTO`**。
  2. `PROXY` 组默认选中 **`LA-FALLBACK`**，当前出口 IP 为 **`74.211.104.33`**（United States / California / Los Angeles）。
  3. 规则表中在海外规则之前显式补齐国内业务域名直连（`aliyuncs.com`、`youdao.com`、`baidu.com`、`deepseek.com`、`bigmodel.cn` -> `DIRECT`）。
  4. 容器侧仅需要出境的中继链路（`FISH_PROXY`、`GEMINI_PROXY`）走 `http://host.docker.internal:7890`；国内直连链路与当前服务器上可直连的 `api.elevenlabs.io` 均保持直连（代码新增可选 `ELEVENLABS_PROXY`，默认留空直连）。
- **备份文件**：`/home/zhangzhiwei/clash/config.yaml.bak-20261207-la-fallback`
- **验证状态**：
  - `mihomo -t -d /home/zhangzhiwei/clash` 校验通过；
  - `PUT http://127.0.0.1:9090/configs?force=true`（payload 热重载）返回 `204`，进程零中断；
  - `*:7890` 监听正常，容器经 `http://host.docker.internal:7890` 可达。

## 2. 改动前 vs 优化后、直连 vs 代理全功能延迟对比（实测于 `easyspeak-api-1`）

| 功能 / 上游链路 | 线上实际策略 | 直连耗时（不走代理） | 改动前走代理（日本 IEPL `31.223.184.215`） | 优化后走代理（洛杉矶 `Jack` `74.211.104.33`） | 结论 |
|---|---|---|---|---|---|
| 有道单词 TTS (`dict.youdao.com/dictvoice`) | **直连** | `273ms` / `301ms` | 不走代理 | 不走代理 | 国内直连极快，无需代理 |
| 有道词典查词 (`dict.youdao.com/jsonapi`) | **直连** | `515ms` / `342ms` | 不走代理 | 不走代理 | 国内直连稳定 |
| 百度 TTS 兜底 (`fanyi.baidu.com/gettts`) | **直连** | `522ms` / `624ms` | 不走代理 | 不走代理 | 国内直连稳定 |
| 阿里云 OSS 封面 (`oss-cn-shenzhen.aliyuncs.com`) | **直连** | `50ms` / `241ms` | 不走代理 | 不走代理 | 同区域内网级延迟 |
| 文本模型 / 测验 / 口语评价 (`dashscope.aliyuncs.com`, `deepseek-v4.1-flash-1017`) | **直连** | `752ms` / `953ms` | 不走代理 | 不走代理 | 国内直连 |
| Qwen Realtime 实时语音 WS (`dashscope.aliyuncs.com`) | **直连** | 建连 `170-189ms`，`session.created` `177-195ms` | 不走代理 | 不走代理 | 全链路纯国内直连 |
| Fish Audio 例句 TTS (`api.fish.audio/v1/tts`) | **走代理 (`FISH_PROXY`)** | `ERR ConnectError 6019-6025ms`（DNS 污染 + SNI 阻断） | `1599ms` (200 OK) | `2089ms` (200 OK) | 必须走代理；跨太平洋至美西生成音频稳定，失败仍自动退回有道/百度 |
| ElevenLabs `/v1/models`（管理/探测） | **直连** | `1493ms` / `932ms` | `447ms` | `915ms` | 服务器直连可用，保留可选 `ELEVENLABS_PROXY` 作兜底开关 |
| ElevenLabs TTS（口语翻译示范音） | **直连** | `871ms` / `1489ms` | `1607ms` | `1093ms` | 服务器直连可用，代码已支持按需开代理 |
| Gemini 4 Live 实时语音 (`generativelanguage.googleapis.com` WS) | **走代理 (`GEMINI_PROXY`)** | `ERR TimeoutError 4003-4004ms`（不可直连） | 建连 `225ms`，Setup `606ms`，首包音频 `703ms`，整轮 `2432ms` | 建连 `776ms`，Setup `1151ms`，首包音频 **`769ms`**，整轮 **`2463ms`** | 必须走代理；切换洛杉矶独享 IP 后首包音频与整轮体感几乎持平（仅差 ~30-66ms），同时避开公共机场 IP 触发 Google 风控 |

## 3. 回滚命令

```bash
cp /home/zhangzhiwei/clash/config.yaml.bak-20261207-la-fallback /home/zhangzhiwei/clash/config.yaml
python3 -c 'import urllib.request,json; cfg=open("/home/zhangzhiwei/clash/config.yaml").read(); urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:9090/configs?force=true", data=json.dumps({"payload":cfg}).encode(), headers={"Content-Type":"application/json"}, method="PUT"))'
curl -s -X PUT http://127.0.0.1:9090/proxies/PROXY -H 'Content-Type: application/json' -d '{"name":"AI-AUTO"}'
```
