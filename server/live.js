
import "dotenv/config";

const trainNumber = "69188";

async function testLiveStatus() {
  try {
    const response = await fetch(
      `https://ir.railcore.tech/v1/trains/${trainNumber}/live`,
      {
        headers: {
          "X-RailCore-Key": process.env.RAILCORE_KEY,
        },
      }
    );

    const result = await response.json();
    

    console.log("HTTP Status:", response.status);

    if (!response.ok) {
      console.log("API Error:", result);
      return;
    }

    const train = result.data;
    const stationList = Object.values(train).find(
  value =>
    Array.isArray(value) &&
    value.some(
      item => item && typeof item === "object" && "stop_type" in item
    )
);

if (!stationList) {
  console.log("Station list not found");
  console.log("Available keys:", Object.keys(train));
  return;
}

console.log("\n--- STATION DATA ---");

const targetCode = "RTM"; 

const targetStation = stationList.find(
  station => station.station_code === targetCode
);
console.log("Full station data:", targetStation);

if (targetStation) {
  console.log("\n--- SELECTED STATION ---");
  console.log("Station:", targetStation.station_name);
  console.log("ETA:", targetStation.eta);
  console.log("ETD:", targetStation.etd);
  console.log("Delay:", targetStation.delay_arrival_minutes);
  console.log("Timing:", targetStation.timing_basis);
} else {
  console.log("Station not found:", targetCode);
}

    // Find destination station
    const destination = train.stations.find(
      (station) => station.stop_type === "DESTINATION"
    );

    console.log("\n--- LIVE TRAIN STATUS ---");
    console.log("Train:", train.train_name);
    console.log("Status:", train.status_text);
    console.log("Current station:", train.current_station_name);

    if (destination) {
      console.log("Destination:", destination.station_name);
      console.log("Expected arrival:", destination.eta);
      console.log(
        "Predicted arrival delay:",
        destination.delay_arrival_minutes,
        "minutes"
      );
      console.log("Timing basis:", destination.timing_basis);
    }

    console.log("Data freshness:", train.freshness?.state);
    console.log("Retrieved at:", train.freshness?.retrieved_at);

  } catch (error) {
    console.error("Request failed:", error.message);
  }
}

testLiveStatus();
