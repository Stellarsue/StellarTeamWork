package execenv

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/pelletier/go-toml/v2"
)

// CodexModelProvider is the safe, non-secret subset of a Codex model provider
// configuration that the daemon may report to the server.
type CodexModelProvider struct {
	ID                 string `json:"id"`
	Name               string `json:"name,omitempty"`
	BaseURL            string `json:"base_url,omitempty"`
	WireAPI            string `json:"wire_api,omitempty"`
	RequiresOpenAIAuth bool   `json:"requires_openai_auth,omitempty"`
	SupportsWebsockets bool   `json:"supports_websockets,omitempty"`
}

type codexProviderConfig struct {
	Name               string `toml:"name"`
	BaseURL            string `toml:"base_url"`
	WireAPI            string `toml:"wire_api"`
	RequiresOpenAIAuth bool   `toml:"requires_openai_auth"`
	SupportsWebsockets bool   `toml:"supports_websockets"`
}

type codexProviderConfigFile struct {
	ModelProvider  string                         `toml:"model_provider"`
	ModelProviders map[string]codexProviderConfig `toml:"model_providers"`
}

var codexProviderIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)

// ListCodexModelProviders reads the shared Codex config and returns only
// provider metadata that is safe to expose to the web application.
func ListCodexModelProviders() (current string, providers []CodexModelProvider, err error) {
	configPath := filepath.Join(resolveSharedCodexHome(), "config.toml")
	data, err := os.ReadFile(configPath)
	if os.IsNotExist(err) {
		return "", []CodexModelProvider{}, nil
	}
	if err != nil {
		return "", nil, fmt.Errorf("read Codex config: %w", err)
	}
	var cfg codexProviderConfigFile
	if err := toml.Unmarshal(data, &cfg); err != nil {
		return "", nil, fmt.Errorf("parse Codex config: %w", err)
	}
	current = strings.TrimSpace(cfg.ModelProvider)
	providers = make([]CodexModelProvider, 0, len(cfg.ModelProviders))
	for id, provider := range cfg.ModelProviders {
		id = strings.TrimSpace(id)
		if id == "" || !codexProviderIDPattern.MatchString(id) {
			continue
		}
		providers = append(providers, CodexModelProvider{
			ID:                 id,
			Name:               strings.TrimSpace(provider.Name),
			BaseURL:            safeCodexProviderURL(provider.BaseURL),
			WireAPI:            strings.TrimSpace(provider.WireAPI),
			RequiresOpenAIAuth: provider.RequiresOpenAIAuth,
			SupportsWebsockets: provider.SupportsWebsockets,
		})
	}
	sort.Slice(providers, func(i, j int) bool { return providers[i].ID < providers[j].ID })
	return current, providers, nil
}

// SwitchCodexModelProvider validates providerID against the local config and
// updates only the root model_provider setting. Provider credentials and
// provider definitions remain untouched.
func SwitchCodexModelProvider(providerID string) (current string, providers []CodexModelProvider, err error) {
	providerID = strings.TrimSpace(providerID)
	if !codexProviderIDPattern.MatchString(providerID) {
		return "", nil, fmt.Errorf("invalid Codex provider id")
	}
	configPath := filepath.Join(resolveSharedCodexHome(), "config.toml")
	data, err := os.ReadFile(configPath)
	if err != nil {
		return "", nil, fmt.Errorf("read Codex config: %w", err)
	}
	var cfg codexProviderConfigFile
	if err := toml.Unmarshal(data, &cfg); err != nil {
		return "", nil, fmt.Errorf("parse Codex config: %w", err)
	}
	if _, ok := cfg.ModelProviders[providerID]; !ok {
		return "", nil, fmt.Errorf("Codex provider %q is not configured on this machine", providerID)
	}

	updated, err := replaceCodexModelProvider(string(data), providerID)
	if err != nil {
		return "", nil, err
	}
	if updated != string(data) {
		if err := writeCodexConfigAtomically(configPath, []byte(updated)); err != nil {
			return "", nil, err
		}
	}
	return ListCodexModelProviders()
}

func safeCodexProviderURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	// Never return credentials, query parameters, fragments, or environment
	// substitutions. The origin and path are enough to identify an endpoint.
	return u.Scheme + "://" + u.Host + strings.TrimRight(u.EscapedPath(), "/")
}

func replaceCodexModelProvider(content, providerID string) (string, error) {
	lines := strings.SplitAfter(content, "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(strings.TrimSuffix(line, "\n"))
		if strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "[") {
			continue
		}
		key, _, ok := strings.Cut(trimmed, "=")
		if !ok || strings.TrimSpace(key) != "model_provider" {
			continue
		}
		newline := "\n"
		if !strings.HasSuffix(line, "\n") {
			newline = ""
		}
		indent := line[:len(line)-len(strings.TrimLeft(line, " \t"))]
		comment := ""
		if commentIndex := strings.Index(trimmed, "#"); commentIndex >= 0 {
			comment = " " + strings.TrimSpace(trimmed[commentIndex:])
		}
		lines[i] = indent + fmt.Sprintf("model_provider = %q", providerID) + comment + newline
		return strings.Join(lines, ""), nil
	}
	separator := ""
	if content != "" && !strings.HasSuffix(content, "\n") {
		separator = "\n"
	}
	return content + separator + fmt.Sprintf("model_provider = %q\n", providerID), nil
}

func writeCodexConfigAtomically(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".config.toml.codex-provider-*")
	if err != nil {
		return fmt.Errorf("create Codex config temp file: %w", err)
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("protect Codex config temp file: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write Codex config: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close Codex config temp file: %w", err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return fmt.Errorf("replace Codex config: %w", err)
	}
	return nil
}
