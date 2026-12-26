import { IText2dComponent, Text2dStyle } from '@gg-web-engine/core';
import { Text, TextStyleOptions } from 'pixi.js';
import { PixiDisplayObjectComponent } from './pixi-display-object.component';
import { PixiVisualTypeDocRepo2D } from '../types';
import { copyContainerState } from '../utils/clone-container';

/**
 * pixi.js implementation of `IText2dComponent`: a pixi `Text`, rasterized at `style.fontSize`
 * pixels and scaled down by the scene's `pixelsPerMeter`, so it is drawn at one texel per screen
 * pixel at camera `zoom` 1 and `scale` is relative to that. Built by `PixiFactory.createText`.
 */
export class PixiTextComponent extends PixiDisplayObjectComponent implements IText2dComponent<PixiVisualTypeDocRepo2D> {
  /** The pixi.js `Text`, rasterized at the style's `fontSize` pixels; `setStyle` rebuilds its style. */
  public readonly nativeSprite!: Text;
  private _style: Text2dStyle = {};

  /** @param pixelsPerMeter - The scene's texel density; the text's base scale is one over it. */
  constructor(
    text: string,
    style: Text2dStyle = {},
    public readonly pixelsPerMeter: number = 100,
  ) {
    super(PixiTextComponent.nativeText(text, pixelsPerMeter));
    this.setStyle(style);
  }

  private static nativeText(text: string, pixelsPerMeter: number): Text {
    const native = new Text({ text });
    native.scale.x = native.scale.y = 1 / pixelsPerMeter;
    return native;
  }

  public get text(): string {
    return this.nativeSprite.text;
  }

  public set text(value: string) {
    this.nativeSprite.text = value;
  }

  public get style(): Text2dStyle {
    return { ...this._style };
  }

  public setStyle(style: Text2dStyle): void {
    this._style = { ...this._style, ...style };
    const native: TextStyleOptions = {};
    const { fontFamily, fontSize, fontWeight, fontStyle, color, stroke, align, anchor } = this._style;
    if (fontFamily !== undefined) native.fontFamily = fontFamily;
    if (fontSize !== undefined) native.fontSize = fontSize;
    if (fontWeight !== undefined) native.fontWeight = fontWeight;
    if (fontStyle !== undefined) native.fontStyle = fontStyle;
    if (color !== undefined) native.fill = color;
    if (stroke !== undefined) native.stroke = { color: stroke.color, width: stroke.width };
    if (align !== undefined) native.align = align;
    this.nativeSprite.style = native;
    if (anchor !== undefined) {
      this.nativeSprite.anchor.set(anchor.x, anchor.y);
    }
  }

  clone(): PixiTextComponent {
    const clone = new PixiTextComponent(this.text, this._style, this.pixelsPerMeter);
    // the native scale copied here already carries the base scale and whatever `scale` was set
    copyContainerState(this.nativeSprite, clone.nativeSprite);
    return clone;
  }
}
