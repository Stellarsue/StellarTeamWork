package protocol

// DirectModelProvider is an API profile, never an executable or a CLI family.
const DirectModelProvider = "openai_compatible"

// DirectModelRequest carries only the text inputs of a running task. Credentials,
// endpoint and model selection are resolved by the server from the binding.
type DirectModelRequest struct {
	DispatchedAt string `json:"dispatched_at"`
	System       string `json:"system"`
	Input        string `json:"input"`
}

type DirectModelResponse struct {
	Model           string `json:"model"`
	Content         string `json:"content"`
	InputTokens     int64  `json:"input_tokens"`
	OutputTokens    int64  `json:"output_tokens"`
	CacheReadTokens int64  `json:"cache_read_tokens"`
}
