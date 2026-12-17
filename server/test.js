
import "dotenv/config";

const trainNumber = "69188";

async function testTrainSchedule() {
  try {
    const response = await fetch(
      `https://ir.railcore.tech/v1/trains/${trainNumber}/schedule`,
      {
        headers: {
          "X-RailCore-Key": process.env.RAILCORE_KEY,
        },
      }
    );

    const result = await response.json();

    console.log("HTTP Status:", response.status);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("API Error:", error.message);
  }
}

testTrainSchedule();
