package api

var defaultTables = []tableConfig{
	{SmallBlind: 1, BigBlind: 2, Depth: 200, Off: true},
	{SmallBlind: 5, BigBlind: 10, Depth: 200},
	{SmallBlind: 25, BigBlind: 50, Depth: 200, Off: true},
	{SmallBlind: 100, BigBlind: 200, Depth: 200, Off: true},
}

const defaultDailyCallCap = 5000
