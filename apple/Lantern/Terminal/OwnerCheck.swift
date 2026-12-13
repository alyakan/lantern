import LocalAuthentication

/// Whether the person holding the phone is its owner, by Face ID (or Touch ID), never the passcode instead: asked before every
/// command, whether or not the app lock is on. A phone that can't do that can't run commands.
enum OwnerCheck: Equatable {
    case ok, cancelled, unavailable, failed
}

/// What a refusal means.
func ownerCheck(of code: LAError.Code?) -> OwnerCheck {
    switch code {
    case .userCancel, .appCancel, .systemCancel, .userFallback: .cancelled
    case .biometryNotAvailable, .biometryNotEnrolled, .passcodeNotSet: .unavailable
    default: .failed
    }
}

/// What to tell the person, or nil (it went, or they chose not to).
func ownerCheckProblem(_ check: OwnerCheck) -> String? {
    switch check {
    case .ok, .cancelled: nil
    case .unavailable: "Running commands needs Face ID (or Touch ID) set up on this \(thisDevice), and it isn't. Turn it on in the \(thisDevice)'s Settings."
    case .failed: "That didn't work, so nothing was run. Try again."
    }
}

/// Asks for Face ID (or Touch ID) with `reason`.
func checkOwner(_ reason: String) async -> OwnerCheck {
    let context = LAContext()
    // No "Enter Password" button: only the face or finger counts.
    context.localizedFallbackTitle = ""
    var why: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &why) else {
        return ownerCheck(of: why.map { LAError.Code(rawValue: $0.code) } ?? nil)
    }
    do {
        return try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) ? .ok : .failed
    } catch let error as LAError {
        return ownerCheck(of: error.code)
    } catch {
        return .failed
    }
}
