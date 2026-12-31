// SPDX-License-Identifier: MIT

package admin

import (
	"fmt"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/idna"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

// Action is a forecast stored with the evidence. It is never dispatched.
type Rule struct {
	Code      string `json:"code"`
	Enabled   bool   `json:"enabled"`
	Threshold int    `json:"threshold"`
	Action    string `json:"action"`
}
type Policy struct {
	Version        int32    `json:"-"`
	Rules          []Rule   `json:"rules"`
	Phrases        []string `json:"phrases"`
	BlockedDomains []string `json:"blockedDomains"`
	TrustedDomains []string `json:"trustedDomains"`
}
type Match struct {
	Code   string `json:"code"`
	Action string `json:"action"`
	Detail string `json:"detail"`
}

func defaultPolicy() Policy {
	return Policy{Rules: []Rule{
		{"postInterval", true, 60, "warn"}, {"commentInterval", true, 10, "warn"},
		{"postsHour", true, 10, "review"}, {"reportsHour", true, 10, "review"},
		{"duplicate", true, 60, "review"}, {"newAccountLink", true, 24, "review"},
		{"phrase", true, 0, "review"}, {"blockedDomain", true, 0, "block"}, {"suspiciousLink", true, 0, "review"},
	}, Phrases: []string{}, BlockedDomains: []string{}, TrustedDomains: []string{"comuniway.com"}}
}

// Limits are in seconds, events, minutes and hours respectively. The
// material query only needs to look back one day even at maximum settings.
var limits = map[string]int{
	"postInterval": 86400, "commentInterval": 86400, "postsHour": 1000, "reportsHour": 1000,
	"duplicate": 1440, "newAccountLink": 720, "phrase": 0, "blockedDomain": 0, "suspiciousLink": 0,
}

func normalized(text string) string {
	return strings.Join(strings.Fields(cases.Fold().String(norm.NFKC.String(text))), " ")
}

func domainName(name string) string {
	name = strings.TrimSuffix(strings.ToLower(name), ".")
	if _, err := netip.ParseAddr(name); err == nil {
		return name
	}
	ascii, err := idna.Lookup.ToASCII(name)
	if err != nil || !strings.Contains(ascii, ".") || len(ascii) > 253 {
		return ""
	}
	for _, part := range strings.Split(ascii, ".") {
		if part == "" || len(part) > 63 {
			return ""
		}
	}
	return ascii
}

func inDomains(host string, domains []string) bool {
	for _, d := range domains {
		if host == d || strings.HasSuffix(host, "."+d) {
			return true
		}
	}
	return false
}

func cleanList(items []string, domains bool) bool {
	if items == nil || len(items) > 100 {
		return false
	}
	seen := map[string]bool{}
	for i, raw := range items {
		value := normalized(raw)
		if domains {
			value = domainName(value)
		} else if utf8.RuneCountInString(value) > 100 {
			return false
		}
		if value == "" || strings.ContainsRune(value, 0) || seen[value] {
			return false
		}
		items[i] = value
		seen[value] = true
	}
	return true
}

func (p Policy) valid() bool {
	seen := map[string]bool{}
	for _, r := range p.Rules {
		limit, ok := limits[r.Code]
		if !ok || seen[r.Code] || r.Threshold > limit || r.Threshold < 0 || (limit > 0 && r.Threshold == 0) ||
			(r.Action != "block" && r.Action != "warn" && r.Action != "review") {
			return false
		}
		seen[r.Code] = true
	}
	if len(seen) != len(limits) || !cleanList(p.Phrases, false) || !cleanList(p.BlockedDomains, true) ||
		!cleanList(p.TrustedDomains, true) {
		return false
	}
	for _, d := range p.BlockedDomains {
		if inDomains(d, p.TrustedDomains) {
			return false
		}
	}
	for _, d := range p.TrustedDomains {
		if inDomains(d, p.BlockedDomains) {
			return false
		}
	}
	return true
}

func (p Policy) rule(code string) Rule {
	for _, r := range p.Rules {
		if r.Code == code {
			return r
		}
	}
	return Rule{}
}

func isWord(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' }

func hasPhrase(s, phrase string) bool {
	first, _ := utf8.DecodeRuneInString(phrase)
	last, _ := utf8.DecodeLastRuneInString(phrase)
	for start := 0; start < len(s); {
		n := strings.Index(s[start:], phrase)
		if n < 0 {
			break
		}
		at := start + n
		before, _ := utf8.DecodeLastRuneInString(s[:at])
		after, _ := utf8.DecodeRuneInString(s[at+len(phrase):])
		if !(isWord(first) && isWord(before)) && !(isWord(last) && isWord(after)) {
			return true
		}
		_, size := utf8.DecodeRuneInString(s[at:])
		start = at + size
	}
	return false
}

// Only parse hostnames locally. No network request or redirect resolution.
// The prefix excludes mail addresses. URL parsing handles userinfo, ports,
// Markdown destinations, numeric hosts and internationalized hostnames.
var linkPattern = regexp.MustCompile(`(?i)(?:^|[^\pL\pN_@.-])(https?://[^\s<>"'()]+|(?:[\pL\pN-]+\.)+(?:[\pL]{2,63}|xn--[a-z0-9-]+|[0-9]{1,3})(?::[0-9]+)?(?:/[^\s<>"'()]*)?)`)
var shorteners = []string{"bit.ly", "tinyurl.com", "t.co", "clck.ru", "is.gd", "goo.gl", "cutt.ly"}

func mixedScript(host string) bool {
	human, _ := idna.Lookup.ToUnicode(host)
	for _, label := range strings.Split(human, ".") {
		latin, cyrillic := false, false
		for _, r := range label {
			latin = latin || unicode.Is(unicode.Latin, r)
			cyrillic = cyrillic || unicode.Is(unicode.Cyrillic, r)
		}
		if latin && cyrillic {
			return true
		}
	}
	return false
}

type linkEvidence struct{ external, blocked, suspicious string }

func (p Policy) inspectLinks(text string) (out linkEvidence) {
	hosts := map[string]bool{}
	for _, match := range linkPattern.FindAllStringSubmatch(text, -1) {
		raw := strings.TrimRight(match[1], ".,!?;:]}»…")
		if !strings.HasPrefix(raw, "https://") && !strings.HasPrefix(raw, "http://") {
			raw = "https://" + raw
		}
		u, err := url.Parse(raw)
		if err != nil {
			continue
		}
		host := domainName(u.Hostname())
		if host == "" {
			continue
		}
		if u.User != nil {
			out.suspicious = "В адресе указаны данные перед @, фактический домен " + host
		}
		if inDomains(host, p.TrustedDomains) {
			continue
		}
		hosts[host] = true
		if out.external == "" {
			out.external = host
		}
		if inDomains(host, p.BlockedDomains) {
			out.blocked = host
		}
		if out.suspicious != "" {
			continue
		}
		_, ipErr := netip.ParseAddr(host)
		switch {
		case ipErr == nil:
			out.suspicious = "Ссылка на IP-адрес " + host
		case mixedScript(host):
			out.suspicious = "Кириллица и латиница в имени домена " + host
		case inDomains(host, shorteners):
			out.suspicious = "Сокращённая ссылка " + host
		case len(hosts) >= 3:
			out.suspicious = "Ссылки на три и более внешних домена"
		}
	}
	return out
}

func (p Policy) evaluate(kind string, item db.AdminMaterialObservationRow) (out []Match) {
	text := normalized(item.Title + "\n" + item.Content)
	links := p.inspectLinks(text)
	for _, rule := range p.Rules {
		if !rule.Enabled {
			continue
		}
		why := ""
		n := rule.Threshold
		switch rule.Code {
		case kind + "Interval":
			if int(item.Gap) < n {
				why = fmt.Sprintf("Интервал %d с при пороге %d с", item.Gap, n)
			}
		case "postsHour":
			if kind == "post" && item.Previous >= int64(n) {
				why = fmt.Sprintf("Постов за час %d при лимите %d", item.Previous+1, n)
			}
		case "duplicate":
			if item.Repeated {
				why = fmt.Sprintf("Тот же текст у автора за последние %d мин", n)
			}
		case "newAccountLink":
			if item.AgeSeconds < int64(n)*3600 && links.external != "" {
				why = fmt.Sprintf("Ссылка на %s в первые %d ч после регистрации", links.external, n)
			}
		case "phrase":
			for _, phrase := range p.Phrases {
				if hasPhrase(text, phrase) {
					why = "Совпадение с фразой «" + phrase + "»"
					break
				}
			}
		case "blockedDomain":
			if links.blocked != "" {
				why = "Домен из стоп-листа " + links.blocked
			}
		case "suspiciousLink":
			why = links.suspicious
		}
		if why != "" {
			out = append(out, Match{rule.Code, rule.Action, why})
		}
	}
	return out
}
