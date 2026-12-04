// SPDX-License-Identifier: GPL-3.0-or-later

/** The data is not an image the radio type recognises, or an operation does not fit the image. */
export class ImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageError";
  }
}
