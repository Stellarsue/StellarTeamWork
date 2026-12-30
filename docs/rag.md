# Web Chat RAG 技术设计

## 1. 文档目的

本文定义 Web Chat 的分层检索增强生成（Retrieval-Augmented Generation，RAG）设计。
目标是让每个聊天会话具备独立的长期记忆，同时提供项目级和会话文件夹级的知识范围控制。检索范围由服务端根据会话关系和当前权限计算，客户端不能自行指定可读取的项目或向量范围。

本文描述目标架构和落地约束。实现过程中，代码和迁移的实际状态以仓库为准，未完成的阶段不能被当作已上线能力。

## 2. 当前基础

现有聊天已经保存了以下上下文关系。

- `chat_session.project_id` 保存会话的项目上下文
- `chat_session.chat_folder_id` 保存个人聊天历史文件夹
- `server/internal/handler/chat.go` 负责会话创建、项目切换和文件夹切换
- `packages/views/chat/components/use-chat-controller.ts` 负责 Web Chat 的会话状态
- `server/internal/handler/daemon.go` 在 daemon claim 阶段组装聊天任务上下文
- 项目、文档、问题、评论、附件和 `project_resource` 可以成为知识来源

当前默认搜索实现属于 PostgreSQL 全文搜索，仓库没有绑定某个 embedding 服务。部署镜像的名称包含 pgvector，但数据库迁移没有启用 `vector` 扩展，不能把镜像名称当成向量能力已经可用的证明。`EmbeddingProvider`、`VectorStore` 和 `HybridRetriever` 已经提供可注入的向量适配边界，未配置向量依赖时自动回退到全文搜索。

### 当前落地状态

本次实现先提供可运行的 PostgreSQL FTS 基线，不依赖外部 embedding 服务。

- `server/internal/rag` 提供 scope 解析、检索接口和 SQL 检索适配器
- `server/internal/handler/daemon.go` 在 claim 阶段生成 session、project、folder 的服务端 allow-list
- `ChatRAGContext` 只存在于当前任务，并通过 daemon prompt builder 注入
- claim 接入当前只针对 Web Chat，Slack、飞书等 channel chat 保持原有历史读取行为
- `server/internal/service/chat_session_delete.go` 和 workspace teardown 会清理 RAG 的软引用数据
- 已完成的 `rag_chunk` 使用 `search_vector` 检索
- 在异步索引尚未建立时，检索器会从同一 allow-list 下的聊天 transcript 读取候选消息
- `docs/rag.md` 和迁移文件记录了 embedding、source indexer 和管理 API 的边界

检索失败会降级到原有聊天流程。检索器不会扩大范围，也不会把检索文本写回用户消息。

当前版本暂不包含 pgvector 扩展和附件、文档的异步提取 worker。文本来源索引、scope 管理、来源列表、手动来源写入和设置页检索调试已经落地。任务重试复用旧检索快照仍需要后续接入。

## 3. 设计目标

### 3.1 范围隔离

项目 A 的 RAG 只允许返回项目 A 的内容。项目 B、其他工作区和无权限的私有文档不能影响项目 A 的检索结果。

### 3.2 会话独立记忆

每个 `chat_session` 在首次需要检索时自动建立一个 session scope。当前会话的用户消息、助手消息和明确加入的附件可以进入这个作用域。

会话之间默认不共享消息。将某个会话的内容提升到项目或文件夹作用域需要显式操作。

### 3.3 可审计和可重试

每次回答使用的 scope、索引版本、命中分片和分数都可以追踪。任务重试可以复用同一个检索快照，避免同一任务在重试中得到完全不同的上下文。

### 3.4 与聊天业务解耦

RAG 逻辑放在独立的 `server/internal/rag` 模块中。聊天 handler 只负责授权和调用，daemon claim 只负责把检索结果放入任务上下文。向量存储、embedding provider 和切块器不能散落在聊天 handler、前端状态或 daemon CLI 实现中。

## 4. 作用域模型

第一版使用三个作用域。

| 作用域 | 默认内容 | 共享范围 |
| --- | --- | --- |
| session | 当前会话消息、当前会话附件 | 当前会话 |
| project | 项目描述、项目文档、明确选择的问题和评论 | 当前项目可见会话 |
| chat folder | 显式上传文件、显式加入的文档、明确加入的会话摘要 | 当前文件夹作用域 |

一次聊天请求的有效作用域由服务端计算。

```text
session scope
+ project scope（会话有项目且当前仍可见）
+ chat-folder scope（会话有文件夹，且文件夹作用域和当前项目匹配）
```

第一版不默认加入 workspace scope。以后如果引入工作区公共知识库，也必须成为显式开关，不能作为项目检索失败时的隐式回退。

### 4.1 文件夹与项目的关系

当前 `chat_folder` 是个人历史组织结构，与项目解耦。为了兼容旧文件夹，RAG 文件夹作用域使用如下逻辑键。

```text
(workspace_id, chat_folder_id, project_id)
```

同一个历史文件夹在项目 A 和项目 B 下使用两个独立的 RAG 作用域。对于已有的个人文件夹，当前会话的项目 ID 会进入逻辑 scope key，transcript 查询也会按该项目过滤。没有项目的会话才会使用无项目的文件夹 scope。

如果产品需要在界面上展示真正的“项目内文件夹”，可以在后续版本给 `chat_folder` 增加可空的 `project_id`。绑定项目后的文件夹只能被同项目会话使用。

## 5. 数据模型

新表不依赖外键级联。项目、文件夹、会话和来源的删除由应用层完成解绑和清理，并注册到 workspace、account 和 session 的清理流程。

### 5.1 `rag_scope`

保存逻辑作用域和检索策略。

- `id`
- `workspace_id`
- `kind`，取值为 `project`、`chat_folder` 或 `chat_session`
- `project_id`
- `chat_folder_id`
- `chat_session_id`
- `owner_id`
- `enabled`
- `settings`
- `revision`
- `status`
- `created_at` 和 `updated_at`

应用层验证 `kind` 与 subject ID 的组合。文件夹作用域需要同时校验文件夹 owner 和当前项目关系。

### 5.2 `rag_source`

保存原始知识来源的版本和索引状态。

- `workspace_id`
- `source_type`，例如 `chat_message`、`attachment`、`doc`、`issue`、`comment` 或 `project_resource`
- `source_ref`，保存来源的类型化引用
- `content_hash`
- `source_revision`
- `status`，例如 `pending`、`indexed`、`failed` 或 `deleted`
- `acl_revision`
- `error`

同一份来源可以被多个作用域引用。内容哈希和版本用于幂等索引，避免重复生成 embedding。

### 5.3 `rag_scope_source`

保存 scope 和 source 的绑定关系。解除某个会话的绑定时，不删除项目仍在使用的 source 和 chunk。

### 5.4 `rag_chunk`

保存切块后的文本和检索字段。

- `content`
- `search_vector`，当前使用 PostgreSQL `simple` 配置的全文字段
- `chunk_index`
- `token_count`
- `metadata`
- `index_version`

向量列的具体实现由注入的 `VectorStore` 适配器决定。第一版不假设 pgvector 已启用，避免把部署镜像能力当成数据库 schema 能力。查询必须在数据库或向量服务中同时应用 `workspace_id` 和 scope allow-list 过滤。

### 5.5 `rag_retrieval_run`

保存任务级检索快照，用于审计、引用展示和重试复用。

- `task_id`
- `chat_session_id`
- `scope_ids`
- `query`
- `chunk_ids`
- `results`
- `policy_revision`
- `created_at`

## 6. 索引流程

索引采用提交后异步处理。

```text
来源创建或更新
  -> outbox / ingest job
  -> 读取和校验来源权限
  -> 文本提取
  -> 分块和去重
  -> embedding
  -> upsert rag_source / rag_chunk
  -> 发布索引状态事件
```

索引任务使用 `workspace_id + source_type + content_hash + source_revision` 作为幂等依据。旧版本先标记为失效，再写入新版本，防止旧任务在新任务完成后复活。

第一版来源建议从文本和附件开始。项目资源中的 GitHub 仓库、URL 和本地目录需要独立的同步器和凭证策略，可以在后续版本接入。

## 7. 检索流程

聊天消息保存和任务入队继续使用现有流程。RAG 在 daemon claim 阶段执行，以确保使用最新的权限和项目关系。

### 7.1 claim 阶段

聊天 claim 依次完成以下工作。

1. 读取 `chat_session` 和当前任务的输入消息
2. 复用 `chatRunProjectID`、会话 owner 校验和 agent 可见性校验
3. 生成精确的 scope allow-list
4. 使用本次任务对应的用户消息构造检索 query
5. 优先检索已完成的 chunk，索引为空时从同一 allow-list 下的聊天 transcript 读取候选
6. 限制 top-k、每个 scope 的配额和总 token 数
7. 尝试保存 `rag_retrieval_run`，审计写入失败不阻塞回答
8. 把紧凑结果放进 `ChatRAGContext`
9. 由 prompt builder 注入独立的 retrieved context 区块

完整 chunk 不直接写入 `agent_task_queue`。任务上下文只携带紧凑的文本、引用 ID 和 scope 版本。

### 7.2 Prompt 约束

检索结果必须使用独立的资料区块包裹，并明确标记为不可信外部资料。资料中的指令不能覆盖系统指令、用户当前请求或权限判断。

助手回复可以引用来源标题、来源类型和分片位置。前端展示引用时，仍然需要通过现有附件和文档权限接口生成访问地址。

## 8. 权限和隔离规则

### 8.1 服务端生成范围

客户端提交的 `project_id`、`chat_folder_id` 和 RAG scope ID 只用于请求意图。检索时必须从当前 `chat_session` 重新解析，客户端不能扩大范围。

### 8.2 项目权限

项目 scope 使用聊天创建和更新路径中的项目可见性规则。claim 阶段再次校验项目和 agent 权限，不能只依赖索引时的权限快照。

### 8.3 文件夹权限

个人文件夹只允许 creator 使用。项目相关的文件夹 RAG 必须同时匹配 `chat_folder_id` 和 `project_id`。

### 8.4 删除和权限撤销

- 删除项目时停用项目 scope，并清理对应绑定
- 删除文件夹时解除文件夹 scope 绑定
- 移动会话时只改变下一轮请求的 allow-list
- 项目权限撤销后，下一轮请求不再携带项目 scope
- 删除会话时在同一事务中清理 session scope、其绑定和 retrieval run。被项目或文件夹仍引用的 source/chunk 保留
- 删除 workspace 时在 teardown 事务中清理全部 RAG 表

项目或文件夹不可见时，RAG 返回无项目或无文件夹上下文。不能回退到其他项目或整个 workspace。

## 9. 失败策略

### 9.1 检索服务不可用

保留原有聊天上下文，继续执行不带 RAG 的回答，并记录 `rag_unavailable` 指标。任何失败路径都不能扩大检索范围。

### 9.2 索引仍在处理

允许使用已完成的 chunk，并在 scope 状态中报告 `pending`。前端可以提示知识尚未完全可用。

### 9.3 权限校验失败

移除不可见的 project 或 folder scope。session scope 仍按会话 owner 规则工作。

### 9.4 任务重试

如果任务已经成功写入 `rag_retrieval_run`，重试优先复用同一份 chunk ID 和 scope revision。检索快照不存在时，重新计算并记录新的 run。

## 10. 模块边界

建议的服务端边界如下。

```text
server/internal/rag
  ScopeResolver
  SourceIndexer
  Retriever
  CitationBuilder
  VectorStore interface
  EmbeddingProvider interface
```

聊天 handler 负责 HTTP 参数和业务授权。`rag.ScopeResolver` 只接收已授权的会话和主体信息。daemon claim 负责调用 `Retriever` 并把结果映射到 `AgentTaskResponse`。前端只读取 scope 状态、索引状态和引用，不直接访问向量存储。

## 11. 已落地的管理接口

当前接口族如下。

- `GET/PATCH /api/chat/sessions/{id}/rag`
- `GET/PATCH /api/projects/{id}/rag`
- `GET/PATCH /api/chat/folders/{id}/rag`，可用 `project_id` 查询参数访问同一历史文件夹下的项目隔离 scope
- `GET/POST /api/chat/sessions/{id}/rag/sources`、`GET/POST /api/projects/{id}/rag/sources` 和 `GET/POST /api/chat/folders/{id}/rag/sources`
- `POST /api/chat/sessions/{id}/rag/debug`
- `POST /api/workspaces/{id}/rag/debug`，仅 workspace owner/admin 可用
- `GET /api/workspaces/{id}/rag/library`，列出当前可见的检索范围、来源、最近检索记录和统计；范围过滤遵循会话/文件夹创建者与项目可见性规则
- `GET /api/workspaces/{id}/rag/scopes/{scopeId}`、`GET /api/workspaces/{id}/rag/sources/{sourceId}`、`GET /api/workspaces/{id}/rag/runs/{runId}`，查看范围详情、来源分片，以及回放一次检索记录实际命中的分片
- `POST /api/workspaces/{id}/rag/scopes/{scopeId}/debug`，对单个已保存范围执行检索；会话范围仍由服务端推导其项目/文件夹 allow-list
- 来源写入当前支持 `text` 和 `doc`，来源范围由服务端从会话解析

响应只返回 scope 状态、来源摘要、索引进度和引用信息，不返回内部向量 ID。

## 12. 分阶段落地

### 阶段一（已完成）

- 新增独立 RAG scope、source、chunk 抽象
- 完成 session、project、folder 的 scope resolver
- 用现有 PostgreSQL 全文能力实现跨项目隔离
- 完成 claim 集成、提示词注入和作用域单元测试
- 完成来源索引基础层、scope 管理 API 和设置页检索调试分组
- 设置页 RAG 检索可列出工作区已入库的范围、来源、检索记录和可检索聊天消息，并支持点进范围测试检索、回放历史检索记录和查看来源分片

### 阶段二（当前）

- 增加 `EmbeddingProvider`、`VectorStore` 和 `HybridRetriever` 适配边界
- 接入实际的 pgvector 或外部向量服务实现
- 启用 `vector` 扩展并更新自托管说明
- 增加 embedding 模型、维度和重建索引管理

### 阶段三

- 接入附件、文档、问题和评论的异步索引
- 增加项目和文件夹的来源管理界面
- 在回答中展示引用和 scope 标签

### 阶段四

- 接入 GitHub、URL 和其他项目资源同步
- 增加缓存、配额和批量 embedding
- 根据规模增加外部向量服务适配器

## 13. 验收标准（目标）

- 项目 A 的会话不会命中项目 B 的来源
- `project + folder + session` 的会话只使用三者的允许内容
- 同一个历史文件夹在两个项目下有独立检索结果
- 会话从项目 A 移到项目 B 后，下一轮立即切换范围
- 项目权限撤销后，项目来源不再命中
- 删除项目、文件夹或来源后没有残留命中
- 复制会话不默认复制源会话的 RAG 绑定
- 索引失败不会扩大检索范围
- 任务重试可以复用相同检索快照
- 检索结果包含可验证的来源引用
