import type { GlobalThemeOverrides } from 'naive-ui'
import { DEFAULT_BRAND_COLOR, deriveBrandPalette, readableTextColor } from '@/utils/brand-color'

/** 深色模式下的通用色，与 style.css 中 .dark 的 --ui-* 变量保持一致。 */
function createDarkCommon(brandColor: string) {
  const palette = deriveBrandPalette(brandColor, true)
  return {
    // 深色下字重统一减 40，避免浅色字在深底上发胖。
    fontWeight: '360',
    fontWeightStrong: '560',
    primaryColor: palette.primary,
    primaryColorHover: palette.primaryHover,
    primaryColorPressed: palette.primaryPressed,
    primaryColorSuppl: palette.primaryHover,
    infoColor: '#82b6d6',
    successColor: '#4bbd86',
    warningColor: '#e2ab5f',
    errorColor: '#ee858b',
    bodyColor: '#101012',
    cardColor: '#1c1c1e',
    modalColor: '#1c1c1e',
    popoverColor: '#242426',
    inputColor: '#232325',
    tableColor: 'transparent',
    tableHeaderColor: '#242426',
    textColorBase: '#f5f5f7',
    textColor1: '#f5f5f7',
    textColor2: '#b6b6bf',
    textColor3: '#98989f',
    placeholderColor: '#98989f',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    dividerColor: 'rgba(255, 255, 255, 0.07)',
    hoverColor: 'rgba(255, 255, 255, 0.06)',
    boxShadow1: '0 1px 3px rgba(0, 0, 0, 0.32)',
    boxShadow2: '0 8px 24px rgba(0, 0, 0, 0.36)',
    boxShadow3: '0 20px 56px rgba(0, 0, 0, 0.48)',
  }
}

export function createNaiveThemeOverrides(dark = false, brandColor = DEFAULT_BRAND_COLOR): GlobalThemeOverrides {
  const light = createLightOverrides(brandColor)
  if (!dark)
    return light
  const palette = deriveBrandPalette(brandColor, true)
  return {
    ...light,
    common: { ...light.common, ...createDarkCommon(brandColor) },
    Tabs: { ...light.Tabs, tabColorSegment: '#2c2c2e' },
    DataTable: {
      borderColor: 'rgba(255, 255, 255, 0.07)',
      thColor: '#242426',
      thColorHover: '#262c34',
      tdColorHover: 'rgba(255, 255, 255, 0.03)',
    },
    Button: {
      ...light.Button,
      fontWeight: '560',
      colorWarning: '#b9813a',
      colorHoverWarning: '#c58d45',
      colorPressedWarning: '#a67331',
      colorFocusWarning: '#c58d45',
      borderWarning: '1px solid #b9813a',
      borderHoverWarning: '1px solid #c58d45',
      borderPressedWarning: '1px solid #a67331',
      borderFocusWarning: '1px solid #c58d45',
      colorError: '#c4545c',
      colorHoverError: '#cf626a',
      colorPressedError: '#b04850',
      colorFocusError: '#cf626a',
      borderError: '1px solid #c4545c',
      borderHoverError: '1px solid #cf626a',
      borderPressedError: '1px solid #b04850',
      borderFocusError: '1px solid #cf626a',
      ...primaryButtonColors(palette),
      textColorSuccess: '#ffffff',
      textColorHoverSuccess: '#ffffff',
      textColorPressedSuccess: '#ffffff',
      textColorFocusSuccess: '#ffffff',
      textColorWarning: '#ffffff',
      textColorHoverWarning: '#ffffff',
      textColorPressedWarning: '#ffffff',
      textColorFocusWarning: '#ffffff',
      textColorError: '#ffffff',
      textColorHoverError: '#ffffff',
      textColorPressedError: '#ffffff',
      textColorFocusError: '#ffffff',
      textColorInfo: '#ffffff',
      textColorHoverInfo: '#ffffff',
      textColorPressedInfo: '#ffffff',
      textColorFocusInfo: '#ffffff',
    },
    Switch: {
      ...light.Switch,
      railColorActive: palette.primary,
      boxShadowFocus: `0 0 0 3px rgba(${palette.rgb}, 0.22)`,
    },
    Modal: { boxShadow: '0 24px 64px rgba(0, 0, 0, 0.45)' },
  }
}

function primaryButtonColors(palette: ReturnType<typeof deriveBrandPalette>) {
  return {
    colorPrimary: palette.fill,
    colorHoverPrimary: palette.fillHover,
    colorPressedPrimary: palette.fillPressed,
    colorFocusPrimary: palette.fillHover,
    textColorPrimary: palette.onFill,
    textColorHoverPrimary: readableTextColor(palette.fillHover),
    textColorPressedPrimary: readableTextColor(palette.fillPressed),
    textColorFocusPrimary: readableTextColor(palette.fillHover),
  }
}

function createLightOverrides(brandColor: string): GlobalThemeOverrides {
  const palette = deriveBrandPalette(brandColor, false)
  return {
    common: {
      primaryColor: palette.primary,
      primaryColorHover: palette.primaryHover,
      primaryColorPressed: palette.primaryPressed,
      primaryColorSuppl: palette.secondary,
      infoColor: palette.secondary,
      successColor: '#187747',
      warningColor: '#995500',
      errorColor: '#c32c30',
      bodyColor: '#f2f2f7',
      cardColor: '#ffffff',
      modalColor: '#ffffff',
      popoverColor: '#ffffff',
      inputColor: '#ffffff',
      tableColor: 'transparent',
      tableHeaderColor: '#f5f5f7',
      textColorBase: '#1c1c1e',
      textColor1: '#1c1c1e',
      textColor2: '#62626b',
      textColor3: '#777780',
      placeholderColor: '#777780',
      borderColor: 'rgba(31, 41, 51, 0.12)',
      dividerColor: 'rgba(31, 41, 51, 0.09)',
      borderRadius: '10px',
      borderRadiusSmall: '6px',
      heightSmall: '32px',
      heightMedium: '40px',
      heightLarge: '46px',
      fontFamily: 'var(--ui-font)',
      fontFamilyMono: 'ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace',
      fontWeight: '400',
      fontWeightStrong: '600',
      boxShadow1: '0 2px 10px rgba(31, 41, 51, 0.05)',
      boxShadow2: '0 12px 32px rgba(31, 41, 51, 0.08)',
      boxShadow3: '0 24px 64px rgba(31, 41, 51, 0.12)',
    },
    Button: {
      heightSmall: '32px',
      heightMedium: '40px',
      heightLarge: '46px',
      borderRadiusSmall: '9px',
      borderRadiusMedium: '10px',
      borderRadiusLarge: '12px',
      fontSizeSmall: '13px',
      fontSizeMedium: '14px',
      fontSizeLarge: '16px',
      fontWeight: '600',
      ...primaryButtonColors(palette),
    },
    Input: {
      heightSmall: '32px',
      heightMedium: '40px',
      heightLarge: '46px',
      borderRadius: '10px',
    },
    Select: {
      peers: {
        InternalSelection: {
          borderRadius: '10px',
        },
      },
    },
    Card: {
      borderRadius: '16px',
      titleFontWeight: '600',
      boxShadow: 'var(--ui-shadow-sm)',
    },
    Tabs: {
      tabColorSegment: '#f5f5f7',
      tabBorderRadius: '10px',
      tabFontWeightActive: '600',
    },
    DataTable: {
      borderColor: 'rgba(60, 60, 67, 0.14)',
      thColor: '#f5f5f7',
      thColorHover: 'rgba(233, 237, 241, 0.96)',
      tdColorHover: 'rgba(244, 246, 248, 0.8)',
    },
    Dialog: {
      borderRadius: '18px',
    },
    Modal: {
      boxShadow: '0 24px 64px rgba(31, 41, 51, 0.14)',
    },
    Switch: {
      railColorActive: palette.primary,
      boxShadowFocus: `0 0 0 3px rgba(${palette.rgb}, 0.16)`,
    },
  }
}
