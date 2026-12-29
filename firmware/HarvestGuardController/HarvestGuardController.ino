#include <WiFi.h>
#include <HTTPClient.h>
#include <DHT.h>
#include <Wire.h>
#include <BH1750.h>

// ================================
// Wi-Fi Configuration
// ================================

const char* WIFI_NAME = "Galaxy A71CD02";
const char* WIFI_PASSWORD = "051003020833";

const char* TELEMETRY_URL = "http://10.134.203.169:8000/telemetry";

constexpr unsigned long WIFI_RETRY_INTERVAL = 20000;

unsigned long lastWiFiRetry = 0;


// ================================
// Sensor Configuration
// ================================

// Soil moisture sensor
constexpr int SOIL_PIN = 34;
constexpr int DRY_RAW = 3000;
constexpr int WET_RAW = 1300;
constexpr int SOIL_SAMPLES = 20;

// DHT11 sensor
constexpr int DHT_PIN = 27;
#define DHT_TYPE DHT11

DHT dht(DHT_PIN, DHT_TYPE);

// BH1750 light intensity sensor
constexpr int SDA_PIN = 21;
constexpr int SCL_PIN = 22;
constexpr uint8_t BH1750_ADDRESS = 0x23;

BH1750 lightMeter;

bool lightSensorReady = false;

// Reading interval
constexpr unsigned long INTERVAL = 5000;

unsigned long lastReading = 0;


// ================================
// Connect to Wi-Fi
// ================================

void onWiFiLost(WiFiEvent_t event, WiFiEventInfo_t info) {
    Serial.printf(
        "Wi-Fi lost. Reason: %d\n",
        info.wifi_sta_disconnected.reason
    );
}


void connectWiFi() {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);

    WiFi.setSleep(false);

    WiFi.onEvent(
        onWiFiLost,
        ARDUINO_EVENT_WIFI_STA_DISCONNECTED
    );

    WiFi.begin(WIFI_NAME, WIFI_PASSWORD);

    Serial.print("Connecting to Wi-Fi");

    unsigned long startTime = millis();

    while (WiFi.status() != WL_CONNECTED &&
           millis() - startTime < 15000) {
        delay(500);
        Serial.print(".");
    }

    Serial.println();

    if (WiFi.status() == WL_CONNECTED) {
        Serial.println("Wi-Fi connected!");
        Serial.print("ESP32 IP: ");
        Serial.println(WiFi.localIP());
    } else {
        Serial.println("Wi-Fi connection pending.");
    }

    lastWiFiRetry = millis();
}


// Reconnect if the hotspot drops
void keepWiFiConnected() {
    if (WiFi.status() == WL_CONNECTED ||
        millis() - lastWiFiRetry < WIFI_RETRY_INTERVAL) {
        return;
    }

    lastWiFiRetry = millis();

    Serial.println("Reconnecting to Wi-Fi...");
    WiFi.disconnect();
    WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
}


// ================================
// Read Soil Moisture
// ================================

int readSoilRaw() {
    long total = 0;

    for (int i = 0; i < SOIL_SAMPLES; i++) {
        total += analogRead(SOIL_PIN);
        delay(10);
    }

    return total / SOIL_SAMPLES;
}


long calculateMoisture(int raw) {
    return constrain(
        map(raw, DRY_RAW, WET_RAW, 0, 100),
        0,
        100
    );
}


// ================================
// BH1750 Light Sensor
// ================================

bool initializeLightSensor() {

    lightSensorReady = lightMeter.begin(
        BH1750::CONTINUOUS_HIGH_RES_MODE,
        BH1750_ADDRESS,
        &Wire
    );

    if (lightSensorReady) {
        Serial.println("BH1750 initialized successfully.");
    } else {
        Serial.println("BH1750 initialization failed.");
    }

    return lightSensorReady;
}


float readLightIntensity() {

    // Retry initialization if the sensor is unavailable
    if (!lightSensorReady) {
        if (!initializeLightSensor()) {
            return NAN;
        }

        // Allow the first measurement to complete
        delay(200);
    }

    float lux = lightMeter.readLightLevel();

    // Negative values indicate sensor errors
    if (!isfinite(lux) || lux < 0) {
        lightSensorReady = false;
        return NAN;
    }

    return lux;
}


// ================================
// Validate Sensor Readings
// ================================

bool isDHTValid(float temperature, float humidity) {
    return isfinite(temperature) &&
           isfinite(humidity) &&
           humidity >= 0 &&
           humidity <= 100;
}


bool isLightValid(float lux) {
    return isfinite(lux) && lux >= 0;
}


// ================================
// Send Data to FastAPI
// ================================

void sendTelemetry(long moisture,
                   float temperature,
                   float humidity,
                   float lux) {

    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("Cannot send: Wi-Fi disconnected.");
        return;
    }

    // Soil moisture is always included
    String payload = "{\"device_id\":\"controller\",";
    payload += "\"sensors\":{";
    payload += "\"moisture\":";
    payload += String(moisture);

    // Include DHT11 readings only when valid
    if (isDHTValid(temperature, humidity)) {

        payload += ",\"temperature\":";
        payload += String(temperature, 1);

        payload += ",\"humidity\":";
        payload += String(humidity, 1);

    } else {
        Serial.println("Invalid DHT11 reading.");
    }

    // Include BH1750 reading only when valid
    if (isLightValid(lux)) {

        payload += ",\"light\":";
        payload += String(lux, 1);

    } else {
        Serial.println("Invalid BH1750 reading.");
    }

    // Close JSON object
    payload += "}}";

    WiFiClient client;
    HTTPClient http;

    if (http.begin(client, TELEMETRY_URL)) {

        http.setConnectTimeout(2000);
        http.setTimeout(2000);

        http.addHeader(
            "Content-Type",
            "application/json"
        );

        Serial.print("POST ");
        Serial.println(TELEMETRY_URL);
        Serial.println("Sending JSON:");
        Serial.println(payload);

        int status = http.POST(payload);

        if (status >= 200 && status < 300) {
            Serial.printf(
                "Data sent successfully! HTTP: %d\n",
                status
            );
        } else {
            Serial.printf(
                "Failed to send data. HTTP: %d\n",
                status
            );

            if (status > 0) {
                Serial.println(http.getString());
            } else {
                Serial.println(
                    HTTPClient::errorToString(status)
                );
            }
        }

        http.end();

    } else {
        Serial.println("HTTP initialization failed.");
    }
}


// ================================
// Setup
// ================================

void setup() {
    Serial.begin(115200);

    pinMode(SOIL_PIN, INPUT);
    analogReadResolution(12);

    // Initialize DHT11
    dht.begin();

    Serial.println("==========================");
    Serial.println("HarvestGuard Controller");
    Serial.println("==========================");

    // Initialize I2C communication
    Wire.begin(SDA_PIN, SCL_PIN);

    // Initialize BH1750
    initializeLightSensor();

    connectWiFi();
}


// ================================
// Main Loop
// ================================

void loop() {

    keepWiFiConnected();

    if (millis() - lastReading >= INTERVAL) {

        lastReading = millis();

        // Read soil moisture
        int raw = readSoilRaw();
        long moisture = calculateMoisture(raw);

        // Read DHT11
        float temperature = dht.readTemperature();
        float humidity = dht.readHumidity();

        // Read BH1750 light intensity
        float lux = readLightIntensity();

        // Display readings
        Serial.println();
        Serial.println("==========================");
        Serial.println("HarvestGuard Sensor Data");
        Serial.println("==========================");

        Serial.printf("Soil Raw    : %d\n", raw);
        Serial.printf("Moisture    : %ld%%\n", moisture);

        if (isDHTValid(temperature, humidity)) {

            Serial.printf(
                "Temperature : %.1f C\n", temperature
            );

            Serial.printf(
                "Humidity    : %.1f %%\n", humidity
            );

        } else {
            Serial.println("Temperature : Unavailable");
            Serial.println("Humidity    : Unavailable");
        }

        // Display light intensity
        if (isLightValid(lux)) {

            Serial.printf(
                "Light       : %.1f lux\n", lux
            );

        } else {
            Serial.println("Light       : Unavailable");
        }

        // Send all valid readings to FastAPI
        sendTelemetry(
            moisture,
            temperature,
            humidity,
            lux
        );

        Serial.println("==========================");
    }

    delay(10);
}
