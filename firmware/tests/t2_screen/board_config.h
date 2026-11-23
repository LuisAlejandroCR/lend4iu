// board_config.h: LovyanGFX setup for the 2.8" ILI9341 320x240 SPI screen on the pins of firmware/PINOUT.md.
// Colour order, inversion, panel variant and rotation are single constants here. Keep identical to lend4iu-box/board_config.h.
#pragma once
#define LGFX_USE_V1
#include <LovyanGFX.hpp>

constexpr bool TFT_RGB_ORDER = false;      // confirmed on the real panel in ILI9342 mode (t2, 2026-11-22)
constexpr bool TFT_INVERT = true;          // real panel shows a negative without inversion (black looked white)
constexpr bool TFT_PANEL_ILI9342 = true;   // controller scans natively 320 wide: ILI9341 mode cut the frame on the real panel
constexpr uint8_t TFT_ROTATION = 1;        // with TFT_PANEL_ILI9342: portrait 240x320, upright in the mounted box
constexpr uint32_t TFT_SPI_HZ = 20000000;  // 40 MHz corrupted full-frame pushes over jumper wires

constexpr int PIN_TFT_CS = 10;
constexpr int PIN_TFT_DC = 9;
constexpr int PIN_TFT_RST = 21;
constexpr int PIN_TFT_MOSI = 11;
constexpr int PIN_TFT_SCK = 12;
constexpr int PIN_TFT_MISO = 13;

class LGFX : public lgfx::LGFX_Device {
  lgfx::Bus_SPI _bus;
  lgfx::Panel_ILI9341 _panel41;
  lgfx::Panel_ILI9342 _panel42;

 public:
  LGFX() {
    lgfx::Panel_Device *panel = TFT_PANEL_ILI9342 ? static_cast<lgfx::Panel_Device *>(&_panel42)
                                                  : static_cast<lgfx::Panel_Device *>(&_panel41);
    {
      auto cfg = _bus.config();
      cfg.spi_host = SPI2_HOST;
      cfg.spi_mode = 0;
      cfg.freq_write = TFT_SPI_HZ;
      cfg.freq_read = 16000000;
      cfg.spi_3wire = false;
      cfg.use_lock = true;
      cfg.dma_channel = SPI_DMA_CH_AUTO;
      cfg.pin_sclk = PIN_TFT_SCK;
      cfg.pin_mosi = PIN_TFT_MOSI;
      cfg.pin_miso = PIN_TFT_MISO;
      cfg.pin_dc = PIN_TFT_DC;
      _bus.config(cfg);
      panel->setBus(&_bus);
    }
    {
      auto cfg = panel->config();
      cfg.pin_cs = PIN_TFT_CS;
      cfg.pin_rst = PIN_TFT_RST;
      cfg.pin_busy = -1;
      cfg.panel_width = TFT_PANEL_ILI9342 ? 320 : 240;
      cfg.panel_height = TFT_PANEL_ILI9342 ? 240 : 320;
      cfg.offset_x = 0;
      cfg.offset_y = 0;
      cfg.offset_rotation = 0;
      cfg.readable = false;
      cfg.invert = TFT_INVERT;
      cfg.rgb_order = TFT_RGB_ORDER;
      cfg.dlen_16bit = false;
      cfg.bus_shared = false;
      panel->config(cfg);
    }
    setPanel(panel);
  }
};
