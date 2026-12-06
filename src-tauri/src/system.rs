//! CPU and memory use of this computer, for the sidebar of the desktop app. The browser worker sends the same
//! fields from `/api/local/system`.
use serde::Serialize;
use std::sync::Mutex;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemUsage {
    /// Busy share of all cores since the previous call (0 to 100); None at the first call.
    pub cpu_percent: Option<f32>,
    pub cpu_count: usize,
    /// Bytes in use: the total minus the memory available to new programs.
    pub memory_used: u64,
    pub memory_total: u64,
}

/// Keeps the previous CPU sample: CPU use is a difference between two samples.
pub struct SystemState(Mutex<(System, bool)>);

impl Default for SystemState {
    fn default() -> Self {
        let kind = RefreshKind::nothing().with_cpu(CpuRefreshKind::nothing().with_cpu_usage()).with_memory(MemoryRefreshKind::nothing().with_ram());
        Self(Mutex::new((System::new_with_specifics(kind), false)))
    }
}

impl SystemState {
    pub fn usage(&self) -> SystemUsage {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let (system, sampled) = &mut *guard;
        system.refresh_cpu_usage();
        system.refresh_memory();
        let cpu_percent = if *sampled { Some(system.global_cpu_usage().clamp(0.0, 100.0)) } else { None };
        *sampled = true;
        let memory_total = system.total_memory();
        SystemUsage {
            cpu_percent,
            cpu_count: system.cpus().len(),
            memory_used: memory_total.saturating_sub(system.available_memory()),
            memory_total,
        }
    }
}

#[tauri::command]
pub fn system_usage(state: tauri::State<'_, SystemState>) -> SystemUsage {
    state.usage()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usage_has_memory_and_a_cpu_value_from_the_second_call() {
        let state = SystemState::default();
        let first = state.usage();
        assert!(first.cpu_percent.is_none());
        assert!(first.memory_total > 0 && first.memory_used <= first.memory_total);
        assert!(first.cpu_count > 0);
        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        let second = state.usage();
        let cpu = second.cpu_percent.expect("CPU use after two samples");
        assert!((0.0..=100.0).contains(&cpu));
        let json = serde_json::to_value(&second).unwrap();
        for key in ["cpuPercent", "cpuCount", "memoryUsed", "memoryTotal"] {
            assert!(json.get(key).is_some(), "{key}");
        }
    }
}
