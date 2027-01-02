// SPDX-License-Identifier: MIT

package admin

import (
	"strings"
	"testing"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/stretchr/testify/require"
)

func TestObservationLinks(t *testing.T) {
	policy := defaultPolicy()
	policy.BlockedDomains = []string{"Пример.РФ", "bad.example"}
	require.True(t, policy.valid())
	for _, test := range []struct {
		sample                        string
		external, blocked, suspicious bool
	}{
		{"https://DEV.Comuniway.COM:443/thread/a", false, false, false},
		{"Почта name@bad.example", false, false, false},
		{"Зайти на https://comuniway.com.evil.example", true, false, false},
		{"[подмена](https://comuniway.com@bad.example/a)", true, true, true},
		{"https://bad.example.other.net", true, false, false},
		{"https://notbad.example", true, false, false},
		{"Поддомен SHOP.BAD.EXAMPLE:8080/a", true, true, false},
		{"Пример.рф", true, true, false},
		{"https://xn--e1afmkfd.xn--p1ai", true, true, false},
		{"Ссылка https://127.0.0.1:8000/a", true, false, true},
		{"https://[::1]:8080/a", true, false, true},
		{"проверка раypal.com", true, false, true},
		{"tinyurl.com/abc", true, false, true},
		{"one.example one.example two.example", true, false, false},
		{"one.example two.example three.example", true, false, true},
		{"Просто текст без ссылок", false, false, false},
	} {
		t.Run(test.sample, func(t *testing.T) {
			out := policy.inspectLinks(normalized(test.sample))
			require.Equal(t, test.external, out.external != "")
			require.Equal(t, test.blocked, out.blocked != "")
			require.Equal(t, test.suspicious, out.suspicious != "")
		})
	}
}

func TestObservationSettings(t *testing.T) {
	for _, bad := range []string{"localhost", "*.example.org", "https://example.org", "a..com", "site.net:80", "-a.example", "abc@host.com", "a.b/c", strings.Repeat("x", 64) + ".com"} {
		require.Empty(t, domainName(bad), bad)
	}
	for _, bad := range []func(*Policy){
		func(p *Policy) { p.Rules[1].Code = p.Rules[0].Code },
		func(p *Policy) { p.Rules[0].Action = "ban" },
		func(p *Policy) { p.Rules[4].Threshold = 1441 },
		func(p *Policy) { p.Rules[5].Threshold = 0 },
		func(p *Policy) { p.Phrases = []string{" ТЕСТ ", "тест"} },
		func(p *Policy) { p.BlockedDomains = []string{"dev.comuniway.com"} },
		func(p *Policy) {
			p.BlockedDomains = []string{"example.org"}
			p.TrustedDomains = []string{"shop.example.org"}
		},
	} {
		p := defaultPolicy()
		bad(&p)
		require.False(t, p.valid())
	}
	p := defaultPolicy()
	p.Phrases = []string{"Быстрый  доход", "соль", "[a-z]+"}
	require.True(t, p.valid())
	item := db.AdminMaterialObservationRow{Gap: 60, AgeSeconds: 86400, Previous: 9, Content: "фасоль, сольник, abc, example.com"}
	require.Empty(t, p.evaluate("post", item))
	item.Title = "Быстрый" + strings.Repeat("\n", 3) + "ДОХОД!"
	item.Previous = 10
	item.Gap = 59
	item.Repeated = true
	item.AgeSeconds = 86399
	require.Len(t, p.evaluate("post", item), 5)
	item.Gap = 10
	require.Len(t, p.evaluate("comment", item), 3)
	for i := range p.Rules {
		p.Rules[i].Enabled = false
	}
	require.Empty(t, p.evaluate("comment", item))
}
