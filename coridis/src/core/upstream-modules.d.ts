/**
 * Ambient declarations for the upstream DeepSeek Harness packages imported by
 * the verbatim reference copies under `src/core`. Those packages are not
 * installed in this workspace, so this file keeps editor module resolution
 * working without changing any copied source. Types are opaque (`any`).
 *
 * This file is editor-only: `src/core/tsconfig.json` is not part of the
 * workspace build (`tsconfig.host.json`).
 */

declare module '@deepseek-ai/dsh-agent' {
  export type Agent = any
  export const Agent: any
  export type AgentCancelCause = any
  export const AgentCancelCause: any
  export type AgentEventDispatch = any
  export const AgentEventDispatch: any
  export type AgentFactory = any
  export const AgentFactory: any
  export type AgentHandle = any
  export const AgentHandle: any
  export type AgentModel = any
  export const AgentModel: any
  export type AgentOptions = any
  export const AgentOptions: any
  export type AgentSetup = any
  export const AgentSetup: any
  export type AgentStatus = any
  export const AgentStatus: any
  export type AssistantStreamFrame = any
  export const AssistantStreamFrame: any
  export type CancelOptions = any
  export const CancelOptions: any
  export type CreateAgentOptions = any
  export const CreateAgentOptions: any
  export type Inbox = any
  export const Inbox: any
  export type InboxState = any
  export const InboxState: any
  export type InboxTarget = any
  export const InboxTarget: any
  export type InboxWireState = any
  export const InboxWireState: any
  export type ModelSelection = any
  export const ModelSelection: any
  export type ModelSelectionProjectionState = any
  export const ModelSelectionProjectionState: any
  export type PreStepDecision = any
  export const PreStepDecision: any
  export type RequestErrorAction = any
  export const RequestErrorAction: any
  export type ResumeAgentOptions = any
  export const ResumeAgentOptions: any
  export type SessionStartSource = any
  export const SessionStartSource: any
  export type agentEvents = any
  export const agentEvents: any
  export type assembleContextFor = any
  export const assembleContextFor: any
  export type modelSelectionProjectionDefinition = any
  export const modelSelectionProjectionDefinition: any
}

declare module '@deepseek-ai/dsh-brand' {
  export type Branded = any
  export const Branded: any
  export type BrandedNumber = any
  export const BrandedNumber: any
  export type brandNumber = any
  export const brandNumber: any
  export type brandString = any
  export const brandString: any
}

declare module '@deepseek-ai/dsh-llm' {
  export type AssistantMessage = any
  export const AssistantMessage: any
  export type AssistantStreamAccumulator = any
  export const AssistantStreamAccumulator: any
  export type AssistantStreamRecord = any
  export const AssistantStreamRecord: any
  export type BlockAssembler = any
  export const BlockAssembler: any
  export type ContentBlock = any
  export const ContentBlock: any
  export type ContextFormed = any
  export const ContextFormed: any
  export type ContextSnapshotSection = any
  export const ContextSnapshotSection: any
  export type DeveloperMessage = any
  export const DeveloperMessage: any
  export type FinishReason = any
  export const FinishReason: any
  export type GenerateOptions = any
  export const GenerateOptions: any
  export type HarnessError = any
  export const HarnessError: any
  export type LlmAttemptId = any
  export const LlmAttemptId: any
  export type LlmCallConfig = any
  export const LlmCallConfig: any
  export type LlmCallConfigAdapterDefaults = any
  export const LlmCallConfigAdapterDefaults: any
  export type LlmError = any
  export const LlmError: any
  export type LlmFailure = any
  export const LlmFailure: any
  export type Message = any
  export const Message: any
  export type MessageId = any
  export const MessageId: any
  export type PreparedLlmCall = any
  export const PreparedLlmCall: any
  export type ReasoningEffortId = any
  export const ReasoningEffortId: any
  export type ReplayEnvelope = any
  export const ReplayEnvelope: any
  export type ResolvedRetryPolicy = any
  export const ResolvedRetryPolicy: any
  export type StreamChunk = any
  export const StreamChunk: any
  export type SystemMessage = any
  export const SystemMessage: any
  export type SystemPromptUpdate = any
  export const SystemPromptUpdate: any
  export type TokenUsage = any
  export const TokenUsage: any
  export type ToolCallBlock = any
  export const ToolCallBlock: any
  export type ToolCallId = any
  export const ToolCallId: any
  export type ToolHistory = any
  export const ToolHistory: any
  export type ToolResultMessage = any
  export const ToolResultMessage: any
  export type ToolSchema = any
  export const ToolSchema: any
  export type UserMessage = any
  export const UserMessage: any
  export type boundContextSummary = any
  export const boundContextSummary: any
  export type callConfigEquals = any
  export const callConfigEquals: any
  export type createAssistantMessage = any
  export const createAssistantMessage: any
  export type createDeveloperMessage = any
  export const createDeveloperMessage: any
  export type createSystemMessage = any
  export const createSystemMessage: any
  export type createToolResultMessage = any
  export const createToolResultMessage: any
  export type createUserMessage = any
  export const createUserMessage: any
  export type errorChain = any
  export const errorChain: any
  export type markAgentLoopRequest = any
  export const markAgentLoopRequest: any
}

declare module '@deepseek-ai/dsh-llm/brand' {
  export type ReasoningEffortId = any
  export const ReasoningEffortId: any
}

declare module '@deepseek-ai/dsh-llm/types' {
  export type UserMessage = any
  export const UserMessage: any
}

declare module '@deepseek-ai/dsh-scope' {
  export type AnonymousEntries = any
  export const AnonymousEntries: any
  export type NamedEntries = any
  export const NamedEntries: any
  export type Scope = any
  export const Scope: any
  export type ScopeKey = any
  export const ScopeKey: any
  export type ScopeLayer = any
  export const ScopeLayer: any
  export type Scoped = any
  export const Scoped: any
  export type ScopedLayers = any
  export const ScopedLayers: any
  export type createScope = any
  export const createScope: any
  export type scopeChainOf = any
  export const scopeChainOf: any
  export type scopeOf = any
  export const scopeOf: any
  export type scopeTarget = any
  export const scopeTarget: any
}

declare module '@deepseek-ai/dsh-session' {
  export type AgentCancelCause = any
  export const AgentCancelCause: any
  export type EpochHeader = any
  export const EpochHeader: any
  export type RequestContext = any
  export const RequestContext: any
  export type Session = any
  export const Session: any
  export type SessionEvent = any
  export const SessionEvent: any
  export type SessionEventMap = any
  export const SessionEventMap: any
  export type SessionHeader = any
  export const SessionHeader: any
  export type SessionId = any
  export const SessionId: any
  export type SessionLogOffset = any
  export const SessionLogOffset: any
  export type SessionPreparation = any
  export const SessionPreparation: any
  export type SessionSeq = any
  export const SessionSeq: any
  export type SurfaceIntent = any
  export const SurfaceIntent: any
  export type SystemMessage = any
  export const SystemMessage: any
  export type ToolCallRecovery = any
  export const ToolCallRecovery: any
  export type TurnEndReason = any
  export const TurnEndReason: any
  export type UserMessage = any
  export const UserMessage: any
  export type canonicalHeader = any
  export const canonicalHeader: any
  export type headerEquals = any
  export const headerEquals: any
  export type interruptedTurnClosers = any
  export const interruptedTurnClosers: any
  export type isReplacementSurfaceEvent = any
  export const isReplacementSurfaceEvent: any
}

declare module '@deepseek-ai/dsh-session-persistence' {
  export type SessionHandle = any
  export const SessionHandle: any
  export type SessionPersistence = any
  export const SessionPersistence: any
  export type SessionPersistenceNotFoundError = any
  export const SessionPersistenceNotFoundError: any
}

declare module '@deepseek-ai/dsh-session-projection' {
  export type ProjectionDefinition = any
  export const ProjectionDefinition: any
  export type ProjectionHandle = any
  export const ProjectionHandle: any
}

declare module '@deepseek-ai/dsh-session/types' {
  export type OptionalSessionSeq = any
  export const OptionalSessionSeq: any
  export type SessionId = any
  export const SessionId: any
  export type SessionSeq = any
  export const SessionSeq: any
}

declare module '@deepseek-ai/dsh-system-prompt' {
  export type AssembleContext = any
  export const AssembleContext: any
  export type PromptAssembly = any
  export const PromptAssembly: any
  export type PromptSection = any
  export const PromptSection: any
  export type ToolProviderResult = any
  export const ToolProviderResult: any
  export type joinContextSections = any
  export const joinContextSections: any
  export type renderContextSections = any
  export const renderContextSections: any
  export type renderPrompt = any
  export const renderPrompt: any
}

declare module '@deepseek-ai/dsh-tools' {
  export type ResolvedToolSet = any
  export const ResolvedToolSet: any
  export type ToolActivationError = any
  export const ToolActivationError: any
  export type ToolBatchExecutionError = any
  export const ToolBatchExecutionError: any
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  export type TypertContext = any
  export const TypertContext: any
  export type TypertLookup = any
  export const TypertLookup: any
  export type TypertResource = any
  export const TypertResource: any
}

declare module '@deepseek-ai/dsh-user-approval' {
  export {}
}

declare module '@deepseek-ai/dsh-util-values' {
  export type JsonValue = any
  export const JsonValue: any
  export type assertNever = any
  export const assertNever: any
  export type deepFreeze = any
  export const deepFreeze: any
  export type isJsonValue = any
  export const isJsonValue: any
  export type snapshotJsonValue = any
  export const snapshotJsonValue: any
}

declare module '@deepseek-ai/dsh-workspace' {
  export type SessionActivity = any
  export const SessionActivity: any
}

declare module '@deepseek-ai/dsh-workspace/types' {
  export {}
}

declare module '@deepseek-ai/schemastery' {
  const defaultExport: any
  export default defaultExport
}

declare module 'zod' {
  export type z = any
  export const z: any
}
