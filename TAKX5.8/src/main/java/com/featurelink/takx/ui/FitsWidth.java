package com.featurelink.takx.ui;

/** A component whose height depends on the width it gets, such as wrapped text. */
interface FitsWidth {
    int heightFor(int width);
}
