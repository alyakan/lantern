import LocalAuthentication
import Testing
@testable import Lantern

@Suite("Face ID before a command runs")
struct OwnerCheckTests {
    @Test func cancellingIsNotAFailure() {
        for code in [LAError.Code.userCancel, .appCancel, .systemCancel, .userFallback] {
            #expect(ownerCheck(of: code) == .cancelled)
        }
    }

    @Test func aPhoneWithoutFaceIDCantRunCommands() {
        for code in [LAError.Code.biometryNotAvailable, .biometryNotEnrolled, .passcodeNotSet] {
            #expect(ownerCheck(of: code) == .unavailable)
        }
    }

    @Test func anythingElseFailed() {
        #expect(ownerCheck(of: .authenticationFailed) == .failed)
        #expect(ownerCheck(of: .biometryLockout) == .failed)
        #expect(ownerCheck(of: nil) == .failed)
    }

    @Test func eachSaysWhatToDo() {
        #expect(ownerCheckProblem(.ok) == nil)
        #expect(ownerCheckProblem(.cancelled) == nil)
        #expect(ownerCheckProblem(.unavailable) == "Running commands needs Face ID (or Touch ID) set up on this phone, and it isn't. Turn it on in the phone's Settings.")
        #expect(ownerCheckProblem(.failed) == "That didn't work, so nothing was run. Try again.")
    }
}
