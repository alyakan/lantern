import Foundation
import LanternView
import Testing

@Suite("Zooming a picture")
struct ZoomTests {
    // An iPhone screenshot (1170 x 2532 pixels) in a 402 x 700 viewer on a 3x screen.
    private let stops = zoomStops(container: CGSize(width: 402, height: 700), image: CGSize(width: 1170, height: 2532), pixelsPerPoint: 3)

    @Test func aPictureTallerThanTheViewerOpensWhole() throws {
        let stops = try #require(stops)
        #expect(abs(stops.fit - 700.0 / 2532.0) < 1e-9)
        #expect(stops.fit < 1)
    }

    @Test func oneToOneIsOnePixelToOneScreenPixelAndAPinchGoesFurther() throws {
        // A big picture (2400 x 5200 pixels), so that one to one is well past fit.
        let big = try #require(zoomStops(container: CGSize(width: 402, height: 700), image: CGSize(width: 2400, height: 5200), pixelsPerPoint: 3))
        #expect(abs(big.full - 1.0 / 3.0) < 1e-9)
        #expect(big.most >= big.full * 2)
    }

    @Test func aPictureAlreadyAsSharpAsItGetsStillHasACloserLevel() throws {
        // 300 x 400 pixels in a 390 x 600 viewer: fitted it is bigger than its pixels, so 100% would be smaller than fit.
        let stops = try #require(zoomStops(container: CGSize(width: 390, height: 600), image: CGSize(width: 300, height: 400), pixelsPerPoint: 3))
        #expect(stops.full > stops.fit * 2)
    }

    @Test func aDoubleTapGoesToTheCloserLevelFromFitAndBackToFitFromAnywhereElse() throws {
        let stops = try #require(stops)
        #expect(doubleTapZoom(from: stops.fit, stops) == stops.full)
        #expect(doubleTapZoom(from: stops.full, stops) == stops.fit)
        #expect(doubleTapZoom(from: stops.fit * 1.5, stops) == stops.fit)
    }

    @Test func fittedMeansWholeAndAPagerMayTakeTheSwipe() throws {
        let stops = try #require(stops)
        #expect(isFitted(stops.fit, stops))
        #expect(!isFitted(stops.full, stops))
    }

    @Test func noSizeNoZoom() {
        #expect(zoomStops(container: .zero, image: CGSize(width: 10, height: 10), pixelsPerPoint: 3) == nil)
        #expect(zoomStops(container: CGSize(width: 10, height: 10), image: .zero, pixelsPerPoint: 3) == nil)
        #expect(zoomStops(container: CGSize(width: 10, height: 10), image: CGSize(width: 10, height: 10), pixelsPerPoint: 0) == nil)
    }

    @Test func aPlaceholderHasThePicturesShapeOrAPhoneScreensWhenItsSizeIsUnknown() {
        #expect(pictureAspect(CGSize(width: 1170, height: 2532)) == 1170.0 / 2532.0)
        #expect(abs(pictureAspect(.zero) - 9.0 / 19.5) < 1e-9)
    }
}

@Suite("Where a card's pictures stand")
struct PictureLoadsTests {
    @Test func allStartLoadingAndEachFinishesAlone() {
        var loads = PictureLoads(count: 3)
        #expect((0 ..< 3).allSatisfy { loads[$0] == .loading })
        loads.loaded(1)
        #expect(loads[0] == .loading && loads[1] == .loaded && loads[2] == .loading)
    }

    @Test func aFailureMarksOnlyThatPicture() {
        var loads = PictureLoads(count: 3)
        loads.loaded(0)
        loads.failed(1, "This picture didn't load.")
        #expect(loads[0] == .loaded)
        #expect(loads[1] == .failed("This picture didn't load."))
        #expect(loads[2] == .loading)
        #expect(loads.failedIndices == [1])
    }

    @Test func aPictureThatArrivedIsNotMarkedFailedByALateError() {
        var loads = PictureLoads(count: 2)
        loads.loaded(0)
        loads.failed(0, "late")
        #expect(loads[0] == .loaded)
    }

    @Test func retryPutsAFailedPictureBackToLoadingAndNothingElse() {
        var loads = PictureLoads(count: 2)
        loads.failed(0, "x")
        let first = loads.retry(0)
        #expect(first)
        #expect(loads[0] == .loading)
        let again = loads.retry(0)
        let other = loads.retry(1)
        let outside = loads.retry(7)
        #expect(!again && !other && !outside)
    }

    @Test func everyFailedPictureIsToBeAskedForAgainWhenTheConnectionComesBack() {
        var loads = PictureLoads(count: 4)
        loads.failed(3, "x")
        loads.failed(1, "x")
        loads.loaded(0)
        #expect(loads.failedIndices == [1, 3])
    }

    @Test func aPictureOutsideTheCardChangesNothing() {
        var loads = PictureLoads(count: 2)
        loads.failed(5, "x")
        loads.loaded(5)
        #expect(loads == PictureLoads(count: 2))
        #expect(loads[5] == .loading)
    }
}

@Suite("What a failed picture says")
struct FailureWordsTests {
    @Test func aMacThatNeedsUpdatingSaysSoInItsOwnWords() {
        #expect(pictureFailureWords("Update Lantern on your Mac to see this.") == "Update Lantern on your Mac to see this.")
    }

    @Test func noConnectionIsSaidInOneLine() {
        #expect(pictureFailureWords("Not connected to your Mac.") == "Your Mac isn't connected right now.")
    }

    @Test func anythingElseIsTheSameShortLine() {
        #expect(pictureFailureWords("The operation couldn’t be completed. (JSON error)") == "This picture didn't load.")
    }

    @Test func theTitleCountsFromOne() {
        #expect(pictureCount(0, of: 3) == "1 of 3")
        #expect(pictureCount(2, of: 3) == "3 of 3")
    }
}

@Suite("Swiping between the pictures of an update")
struct PictureSetTests {
    @Test func itOpensOnAllOfTheRowInItsOrderAtTheOneTapped() throws {
        let set = try #require(PictureSet(row: ["e", "c", "a", "b"], tapped: "a"))
        #expect(set.ids == ["e", "c", "a", "b"])
        #expect(set.start == 2)
    }

    @Test func aPictureNotInTheRowOpensNothing() {
        #expect(PictureSet(row: ["a"], tapped: "z") == nil)
        #expect(PictureSet(row: [], tapped: "a") == nil)
    }
}
