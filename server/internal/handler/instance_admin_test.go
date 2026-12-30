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
