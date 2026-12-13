import LanternView
import Testing

@Suite("Making a picture small enough to send")
struct AttachmentsTests {
    @Test func bringsTheLongestSideDownToTheLimitAndKeepsTheShape() {
        #expect(fitLongEdge(width: 4032, height: 3024) == PixelSize(width: imageLongEdge, height: 1176))
        #expect(fitLongEdge(width: 3024, height: 4032) == PixelSize(width: 1176, height: imageLongEdge))
        #expect(fitLongEdge(width: 3000, height: 3000) == PixelSize(width: imageLongEdge, height: imageLongEdge))
        #expect(fitLongEdge(width: 4000, height: 1000, max: 1024) == PixelSize(width: 1024, height: 256))
    }

    @Test func neverMakesAPictureBiggerOrTouchesOneWithNoSize() {
        #expect(fitLongEdge(width: 800, height: 600) == nil)
        #expect(fitLongEdge(width: Double(imageLongEdge), height: 10) == nil)
        #expect(fitLongEdge(width: 0, height: 0) == nil)
        #expect(fitLongEdge(width: .nan, height: 100) == nil)
    }

    @Test func keepsAVeryThinPictureAtLeastOnePixelOnItsShortSide() {
        #expect(fitLongEdge(width: 10_000, height: 1) == PixelSize(width: imageLongEdge, height: 1))
    }

    @Test func fourPicturesStayInsideThe5MBTheMacTakes() {
        #expect(maxImages == 4)
        #expect(maxImages * imageBytes < 5 << 20)
    }

    /// Squeezed harder each time until it weighs little enough: the React Native app's ladder.
    @Test func theSqueezeStepsAreTheReactNativeAppsLadder() {
        #expect(squeezeLadder.map(\.edge) == [1568, 1568, 1568, 1024])
        #expect(squeezeLadder.map(\.quality) == [0.8, 0.6, 0.4, 0.5])
    }

    @Test func saysHowManyPhotos() {
        #expect([photosLabel(1), photosLabel(2), photosLabel(4)] == ["1 photo", "2 photos", "4 photos"])
    }

    /// Never more than are allowed, whatever the picker gave back.
    @Test func roomIsWhatIsLeftOfFour() {
        #expect(photoRoom(attached: 0) == 4)
        #expect(photoRoom(attached: 3) == 1)
        #expect(photoRoom(attached: 6) == 0)
    }
}
