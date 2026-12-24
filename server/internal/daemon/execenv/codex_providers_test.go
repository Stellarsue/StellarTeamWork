package execenv

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeCodexProviderConfig(t *testing.T, content string) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	if err := os.WriteFile(filepath.Join(home, "config.toml"), []byte(content), 0o600); err != nil {
		t.Fatalf("write config.toml: %v", err)
	}
	return home
}

func TestListCodexModelProvidersRedactsURLsAndSorts(t *testing.T) {
	writeCodexProviderConfig(t, `model_provider = "zeta"

[model_providers.zeta]
name = "Zeta"
base_url = "https://user:secret@example.test/v1/?api_key=hidden#fragment"
wire_api = "responses"
requires_openai_auth = true
supports_websockets = true

[model_providers.alpha]
base_url = "http://localhost:8080/api?token=hidden"
`)

	current, providers, err := ListCodexModelProviders()
	if err != nil {
		t.Fatalf("ListCodexModelProviders: %v", err)
	}
	if current != "zeta" {
		t.Fatalf("current provider = %q, want zeta", current)
	}
	if len(providers) != 2 || providers[0].ID != "alpha" || providers[1].ID != "zeta" {
		t.Fatalf("providers = %+v, want sorted alpha/zeta", providers)
	}
	if got := providers[1].BaseURL; got != "https://example.test/v1" {
		t.Fatalf("redacted URL = %q", got)
	}
	if strings.Contains(providers[1].BaseURL, "secret") || strings.Contains(providers[1].BaseURL, "api_key") {
		t.Fatal("provider URL leaked credentials or query parameters")
	}
}

func TestSwitchCodexModelProviderPreservesConfigAndUpdatesOnlyRoot(t *testing.T) {
	home := writeCodexProviderConfig(t, `# keep this comment
model = "gpt-5-codex"
model_provider = "alpha" # active provider

[model_providers.alpha]
name = "Alpha"

[model_providers.beta]
name = "Beta"
base_url = "https://beta.example/v1"
`)

	current, providers, err := SwitchCodexModelProvider("beta")
	if err != nil {
		t.Fatalf("SwitchCodexModelProvider: %v", err)
	}
	if current != "beta" || len(providers) != 2 {
		t.Fatalf("switch result = current %q, providers %+v", current, providers)
	}
	data, err := os.ReadFile(filepath.Join(home, "config.toml"))
	if err != nil {
		t.Fatalf("read switched config: %v", err)
	}
	text := string(data)
	if !strings.Contains(text, "# keep this comment") || !strings.Contains(text, `model = "gpt-5-codex"`) {
		t.Fatalf("switch did not preserve unrelated config: %s", text)
	}
	if !strings.Contains(text, `model_provider = "beta" # active provider`) {
		t.Fatalf("switch did not replace the root provider line cleanly: %s", text)
	}
}

func TestSwitchCodexModelProviderRejectsUnknownProvider(t *testing.T) {
	writeCodexProviderConfig(t, `[model_providers.alpha]
name = "Alpha"
`)
	if _, _, err := SwitchCodexModelProvider("missing"); err == nil {
		t.Fatal("SwitchCodexModelProvider accepted an unknown provider")
	}
}

func TestListCodexModelProvidersMissingConfigIsEmpty(t *testing.T) {
	t.Setenv("CODEX_HOME", t.TempDir())
	current, providers, err := ListCodexModelProviders()
	if err != nil {
		t.Fatalf("ListCodexModelProviders: %v", err)
	}
	if current != "" || len(providers) != 0 {
		t.Fatalf("missing config result = current %q, providers %+v", current, providers)
	}
}
