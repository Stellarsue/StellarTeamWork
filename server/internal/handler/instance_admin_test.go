package handler

import "testing"

func TestInstanceAdminForEmailMatchesConfiguredLoginsCaseInsensitively(t *testing.T) {
	h := &Handler{cfg: Config{InstanceAdminEmails: []string{" Admin@Example.com ", "root"}}}
	for _, email := range []string{"admin@example.com", "ADMIN@example.com", "root"} {
		if !h.instanceAdminForEmail(email) {
			t.Fatalf("instanceAdminForEmail(%q) = false, want true", email)
		}
	}
	for _, email := range []string{"", "member@example.com", "root2"} {
		if h.instanceAdminForEmail(email) {
			t.Fatalf("instanceAdminForEmail(%q) = true, want false", email)
		}
	}
}

func TestNormalizeInstanceAdminEmailsTrimsLowercasesAndDeduplicates(t *testing.T) {
	got := normalizeInstanceAdminEmails([]string{" Admin@Example.com ", "root", "admin@example.com", "", "ROOT"})
	want := []string{"admin@example.com", "root"}
	if len(got) != len(want) {
		t.Fatalf("normalizeInstanceAdminEmails() = %#v, want %#v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("normalizeInstanceAdminEmails()[%d] = %q, want %q", i, got[i], want[i])
		}
	}
}
