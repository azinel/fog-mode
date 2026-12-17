import "dotenv/config";

const stationCode = "RTM";

async function testStationBoard() {
  try {
    const response = await fetch(
      `https://ir.railcore.tech/v1/stations/${stationCode}/live`,
      {
        headers: {
          "X-RailCore-Key": process.env.RAILCORE_KEY
        }
      }
    );

    const result = await response.json();

    console.log("HTTP Status:", response.status);
    console.log(JSON.stringify(result, null, 2));

  } catch (error) {
    console.error("API Error:", error.message);
  }
}

testStationBoard();