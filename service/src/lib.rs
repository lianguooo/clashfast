mod channel;
mod core;
#[cfg(any(feature = "client", feature = "standalone"))]
pub mod execution;
#[cfg(any(feature = "client", feature = "standalone"))]
pub mod management;

#[cfg(feature = "client")]
mod client;

pub use channel::{
    CHANNEL_IDENTITY, ChannelIdentity, MACOS_APP_BUNDLE_ID, MACOS_SERVICE_ID, SERVICE_DISPLAY_NAME, SERVICE_SLUG,
    WINDOWS_SERVICE_NAME,
};
pub use core::{
    AuthenticatedRequest, AuthenticatedSessionRequest, ClashConfig, CoreAvailability, CoreConfig, CoreInspection,
    CoreRequirement, InstallationStatus, IpcCommand, MacosProxyConfig, OWNER_TOKEN_FILE_NAME, OwnerCredentials,
    OwnerIdentity, OwnerSessionHandle, OwnerSessionProof, ProtocolInfo, ProtocolVersion, ProxyApplyOutcome,
    RemoteProvider, RuntimeAsset, RuntimeBundle, RuntimeFileOutcome, RuntimeFileRequest, SERVICE_PROTOCOL_HEADER,
    SESSION_TOKEN_HEX_LEN, ServiceErrorCode, ServiceLifecycleState, ServiceStatusSnapshot, StageRejection,
    StageRuntimeOutcome, StartClashRequest, StartClashResult, WriterConfig, mihomo_ipc_path, owner_key,
};
pub use core::{CORE_DISPLACED_EXTENSION, CORE_STAGING_EXTENSION, OwnerPaths, ServicePaths, service_paths};

#[cfg(feature = "standalone")]
pub use core::{
    ActiveOwnerState, DesiredState, REPAIR_IN_PROGRESS_EXIT_CODE, ServiceOwnerGuard, ServiceRepairGate,
    acquire_service_owner, acquire_service_repair_gate, cleanup_stale_owner_state, flush_service_log,
    init_service_logging, load_active_owner, load_owner_desired_state, prepare_core_install_directory,
    prepare_service_install_directory, reconcile_service_startup, repair_active_owner_state,
    require_trusted_core_source, restore_desired_state, run_ipc_server, run_ipc_supervisor_until_shutdown,
    service_lifecycle_state, set_service_lifecycle_state, stop_ipc_server,
};

#[cfg(feature = "test")]
pub use core::test_owner_credentials;
#[cfg(all(feature = "test", unix))]
pub use core::test_owner_credentials_for_uid;
#[cfg(all(feature = "standalone", feature = "test"))]
pub use core::{CoreWatchdogTestConfig, set_core_watchdog_config_for_tests};

#[cfg(feature = "client")]
pub use client::*;

#[cfg(all(target_os = "macos", not(feature = "test")))]
pub static IPC_PATH: &str = "/var/run/wv-service/service.sock";
#[cfg(all(unix, not(target_os = "macos"), not(feature = "test")))]
pub static IPC_PATH: &str = "/run/wv-service/service.sock";
#[cfg(all(windows, not(feature = "test")))]
pub static IPC_PATH: &str = r"\\.\pipe\wv-service";

#[cfg(all(feature = "test", unix))]
pub static IPC_PATH: &str = "/tmp/wv-service-ipc-test/service.sock";
#[cfg(all(feature = "test", windows))]
pub static IPC_PATH: &str = r"\\.\pipe\wv-service-test";

#[cfg(any(feature = "standalone", feature = "client"))]
pub static IPC_AUTH_EXPECT: &str =
    r#"A thing of beauty is a joy for ever. Its loveliness increases; it will never pass into nothingness."#;

pub static VERSION: &str = env!("CARGO_PKG_VERSION");
pub const PROTOCOL_EPOCH: u16 = 2;
// Revision 7 changes the approved executable names on both ends. Keep the
// existing registration and IPC channel so the GUI can detect and repair v6.
pub const PROTOCOL_REVISION: u16 = 7;
pub const MIN_SUPPORTED_CLIENT_REVISION: u16 = 7;
pub const MIN_REQUIRED_SERVICE_REVISION: u16 = 7;
/// Revision that introduced `/clash/stage-runtime`.
/// This is a capability gate, not the minimum compatible service revision.
pub const MIN_SERVICE_REVISION_FOR_RUNTIME_STAGING: u16 = 2;
/// Capability revision for `/clash/runtime-file`.
pub const MIN_SERVICE_REVISION_FOR_RUNTIME_FILE_READ: u16 = 3;
/// Capability revision for reading core-updated geo databases through `/clash/runtime-file`.
pub const MIN_SERVICE_REVISION_FOR_RUNTIME_GEO_READ: u16 = 6;

/// Executable stems are independent of the service registration and IPC names.
pub const CORE_BINARY: &str = "clashfast-core";
pub const SERVICE_BINARY: &str = "clashfast-service";

pub fn core_file_name() -> String {
    format!("{CORE_BINARY}{}", std::env::consts::EXE_SUFFIX)
}

pub fn service_file_name() -> String {
    format!("{SERVICE_BINARY}{}", std::env::consts::EXE_SUFFIX)
}
