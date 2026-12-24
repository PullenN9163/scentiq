/**
 * A ref that reports an image which failed before React was listening. A picture in the server's
 * HTML can be refused before the page hydrates, and then its error event is never heard.
 */
export const reportFailed = (fail: () => void) => (image: HTMLImageElement | null) => {
  if (image?.complete && image.currentSrc && image.naturalWidth === 0) fail();
};
