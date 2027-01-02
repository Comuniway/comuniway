// SPDX-License-Identifier: MIT

package admin

import (
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

type serverResources struct {
	memory, total int64
	cpu           *float64
	processOnly   bool
}

type resourceSampler struct {
	total, idle int64
	processTime time.Duration
	at          time.Time
}

// A sandbox may expose /proc/self without the host's CPU and memory data.
// In that case keep both figures scoped to the process, with no total RAM.
func (s *resourceSampler) read() serverResources {
	now := time.Now()
	total, idle := readCPU()
	memory, capacity := readMemory()
	if total > 0 && capacity > 0 {
		result := serverResources{memory: memory, total: capacity}
		if s.total > 0 && total > s.total && idle >= s.idle && idle-s.idle <= total-s.total {
			pct := 100 * (1 - float64(idle-s.idle)/float64(total-s.total))
			result.cpu = &pct
		}
		*s = resourceSampler{total: total, idle: idle}
		return result
	}
	result := serverResources{processOnly: true, memory: processMemory()}
	elapsed, ok := processCPU()
	if ok && !s.at.IsZero() && now.After(s.at) && elapsed >= s.processTime {
		pct := 100 * float64(elapsed-s.processTime) / float64(now.Sub(s.at))
		result.cpu = &pct
	}
	*s = resourceSampler{}
	if ok {
		s.processTime = elapsed
		s.at = now
	}
	return result
}

func readCPU() (int64, int64) {
	b, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0
	}
	line, _, _ := strings.Cut(string(b), "\n")
	fields := strings.Fields(line)
	if len(fields) < 6 || fields[0] != "cpu" {
		return 0, 0
	}
	var total, idle int64
	// guest and guest_nice are already included in user and nice.
	for i, field := range fields[1:min(9, len(fields))] {
		ticks, e := strconv.ParseInt(field, 10, 64)
		if e != nil || ticks < 0 {
			return 0, 0
		}
		total += ticks
		if i == 3 || i == 4 {
			idle += ticks
		}
	}
	return total, idle
}

func readMemory() (int64, int64) {
	b, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	var total, available int64
	for line := range strings.SplitSeq(string(b), "\n") {
		fields := strings.Fields(line)
		if len(fields) != 3 || fields[2] != "kB" {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			total, _ = strconv.ParseInt(fields[1], 10, 64)
		case "MemAvailable:":
			value, err := strconv.ParseInt(fields[1], 10, 64)
			if err != nil || value < 0 || value > total {
				return 0, 0
			}
			available = value
			return (total - available) * 1024, total * 1024
		}
	}
	return 0, 0
}

func processMemory() int64 {
	if b, err := os.ReadFile("/proc/self/statm"); err == nil {
		if fields := strings.Fields(string(b)); len(fields) > 1 {
			if rss, e := strconv.ParseInt(fields[1], 10, 64); e == nil && rss > 0 {
				return rss * int64(os.Getpagesize())
			}
		}
	}
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	return int64(mem.Sys - mem.HeapReleased)
}
